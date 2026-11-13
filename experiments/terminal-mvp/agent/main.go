// clayton-agent shares one shell on this Linux host through the Clayton relay.
//
// It runs the shell in a PTY that outlives relay connections, streams PTY output
// to the relay as binary WebSocket messages, and applies keyboard input and resize
// commands that viewers send back. Anyone holding the token gets this shell.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"math/rand/v2"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"regexp"
	"sync"
	"syscall"
	"time"

	"github.com/coder/websocket"
	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

const (
	maxCommandBytes  = 128 * 1024
	maxPendingOutput = 256 * 1024
	pingInterval     = 20 * time.Second
	pingTimeout      = 10 * time.Second
	dialTimeout      = 15 * time.Second
	maxBackoff       = 30 * time.Second
)

var hostIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

var errUnauthorized = errors.New("relay rejected the token (HTTP 401)")

func main() {
	defaultHost, _ := os.Hostname()
	defaultShell := os.Getenv("SHELL")
	if defaultShell == "" {
		defaultShell = "/bin/sh"
	}
	server := flag.String("server", "", "relay base URL, e.g. https://clayton.example.workers.dev")
	hostID := flag.String("host", defaultHost, "host ID viewers connect to ([A-Za-z0-9_-], up to 64 chars)")
	shell := flag.String("shell", defaultShell, "shell to run")
	flag.Parse()

	token := os.Getenv("CLAYTON_TOKEN")
	switch {
	case *server == "":
		log.Fatal("-server is required")
	case !hostIDPattern.MatchString(*hostID):
		log.Fatalf("invalid -host %q: use 1-64 letters, digits, '-' or '_'", *hostID)
	case token == "":
		log.Fatal("set CLAYTON_TOKEN in the environment")
	}
	base, err := url.Parse(*server)
	if err != nil || (base.Scheme != "https" && base.Scheme != "http") || base.Host == "" {
		log.Fatalf("invalid -server %q: expected an http(s) URL", *server)
	}
	relayURL := base.JoinPath("api", "hosts", *hostID, "agent").String()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	term := newTerminal(*shell)
	go term.run(ctx)

	log.Printf("sharing %s as host %q via %s", *shell, *hostID, base.Redacted())
	err = serve(ctx, relayURL, token, term)
	if err != nil && !errors.Is(err, context.Canceled) {
		log.Fatal(err)
	}
}

// serve keeps one relay connection open, reconnecting with bounded backoff.
func serve(ctx context.Context, relayURL, token string, term *terminal) error {
	backoff := time.Second
	for {
		started := time.Now()
		err := connectOnce(ctx, relayURL, token, term)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if errors.Is(err, errUnauthorized) {
			return err
		}
		if time.Since(started) > time.Minute {
			backoff = time.Second
		}
		wait := backoff/2 + rand.N(backoff/2+1)
		log.Printf("relay connection ended: %v; reconnecting in %s", err, wait.Round(time.Millisecond))
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
		backoff = min(backoff*2, maxBackoff)
	}
}

func connectOnce(ctx context.Context, relayURL, token string, term *terminal) error {
	dialCtx, cancelDial := context.WithTimeout(ctx, dialTimeout)
	conn, resp, err := websocket.Dial(dialCtx, relayURL, &websocket.DialOptions{
		HTTPHeader: http.Header{"Authorization": {"Bearer " + token}},
	})
	cancelDial()
	if err != nil {
		if resp != nil && resp.StatusCode == http.StatusUnauthorized {
			return errUnauthorized
		}
		return fmt.Errorf("dial: %w", err)
	}
	defer conn.CloseNow()
	conn.SetReadLimit(maxCommandBytes)
	log.Print("connected to relay")

	connCtx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)

	go func() { cancel(sendOutput(connCtx, conn, term)) }()
	go func() { cancel(keepAlive(connCtx, conn)) }()
	go func() { cancel(receiveCommands(connCtx, conn, term)) }()

	<-connCtx.Done()
	if ctx.Err() != nil {
		conn.Close(websocket.StatusGoingAway, "agent shutting down")
	}
	return context.Cause(connCtx)
}

func sendOutput(ctx context.Context, conn *websocket.Conn, term *terminal) error {
	for {
		chunk, err := term.output.next(ctx)
		if err != nil {
			return err
		}
		if err := conn.Write(ctx, websocket.MessageBinary, chunk); err != nil {
			// Put it back so the next connection still delivers it.
			term.output.unread(chunk)
			return fmt.Errorf("write: %w", err)
		}
	}
}

func keepAlive(ctx context.Context, conn *websocket.Conn) error {
	ticker := time.NewTicker(pingInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			pingCtx, cancel := context.WithTimeout(ctx, pingTimeout)
			err := conn.Ping(pingCtx)
			cancel()
			if err != nil {
				return fmt.Errorf("ping: %w", err)
			}
		}
	}
}

type command struct {
	Type string `json:"type"`
	Data string `json:"data"`
	Cols int    `json:"cols"`
	Rows int    `json:"rows"`
}

func receiveCommands(ctx context.Context, conn *websocket.Conn, term *terminal) error {
	for {
		kind, data, err := conn.Read(ctx)
		if err != nil {
			return fmt.Errorf("read: %w", err)
		}
		if kind != websocket.MessageText {
			continue
		}
		// The relay validates commands too, but this process is the execution boundary.
		var cmd command
		if err := json.Unmarshal(data, &cmd); err != nil {
			continue
		}
		switch cmd.Type {
		case "input":
			if cmd.Data != "" {
				term.write([]byte(cmd.Data))
			}
		case "resize":
			if cmd.Cols >= 1 && cmd.Cols <= 1000 && cmd.Rows >= 1 && cmd.Rows <= 1000 {
				term.resize(uint16(cmd.Cols), uint16(cmd.Rows))
			}
		}
	}
}

// terminal owns the shell and its PTY. The shell is restarted if it exits.
type terminal struct {
	shell  string
	output *outbox

	mu   sync.Mutex
	ptmx *os.File
	size pty.Winsize
}

func newTerminal(shell string) *terminal {
	return &terminal{shell: shell, output: newOutbox(maxPendingOutput), size: pty.Winsize{Cols: 80, Rows: 24}}
}

func (t *terminal) run(ctx context.Context) {
	for ctx.Err() == nil {
		if err := t.runShell(ctx); err != nil {
			t.output.push([]byte(fmt.Sprintf("\r\n[clayton] shell failed: %v\r\n", err)))
		}
		if ctx.Err() != nil {
			return
		}
		t.output.push([]byte("\r\n[clayton] shell exited; starting a new one\r\n"))
		select {
		case <-ctx.Done():
		case <-time.After(time.Second):
		}
	}
}

func (t *terminal) runShell(ctx context.Context) error {
	cmd := exec.Command(t.shell, "-l")
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor")
	if home, err := os.UserHomeDir(); err == nil {
		cmd.Dir = home
	}
	t.mu.Lock()
	size := t.size
	t.mu.Unlock()
	ptmx, err := pty.StartWithSize(cmd, &size)
	if err != nil {
		return err
	}
	t.mu.Lock()
	t.ptmx = ptmx
	t.mu.Unlock()

	stopKill := context.AfterFunc(ctx, func() { _ = cmd.Process.Signal(syscall.SIGHUP) })
	defer stopKill()

	buf := make([]byte, 32*1024)
	for {
		n, err := ptmx.Read(buf)
		if n > 0 {
			t.output.push(append([]byte(nil), buf[:n]...))
		}
		if err != nil {
			break // EIO once the shell and its children close the PTY.
		}
	}
	t.mu.Lock()
	t.ptmx = nil
	t.mu.Unlock()
	_ = ptmx.Close()
	_ = cmd.Wait()
	return nil
}

func (t *terminal) write(data []byte) {
	t.mu.Lock()
	ptmx := t.ptmx
	t.mu.Unlock()
	if ptmx != nil {
		_, _ = ptmx.Write(data)
	}
}

func (t *terminal) resize(cols, rows uint16) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.size = pty.Winsize{Cols: cols, Rows: rows}
	if t.ptmx == nil {
		return
	}
	_ = pty.Setsize(t.ptmx, &t.size)
	// Signal the foreground job even when the size did not change, so a viewer that
	// just joined gets a full redraw from programs like vim or htop.
	if raw, err := t.ptmx.SyscallConn(); err == nil {
		_ = raw.Control(func(fd uintptr) {
			if pgrp, err := unix.IoctlGetInt(int(fd), unix.TIOCGPGRP); err == nil && pgrp > 0 {
				_ = unix.Kill(-pgrp, unix.SIGWINCH)
			}
		})
	}
}

// outbox buffers PTY output between relay connections, keeping the newest bytes
// when it overflows so the shell never blocks on a slow or missing relay.
type outbox struct {
	mu      sync.Mutex
	chunks  [][]byte
	size    int
	limit   int
	waiting chan struct{}
}

func newOutbox(limit int) *outbox {
	return &outbox{limit: limit, waiting: make(chan struct{}, 1)}
}

func (o *outbox) push(chunk []byte) {
	o.mu.Lock()
	o.chunks = append(o.chunks, chunk)
	o.size += len(chunk)
	for o.size > o.limit && len(o.chunks) > 1 {
		o.size -= len(o.chunks[0])
		o.chunks = o.chunks[1:]
	}
	o.mu.Unlock()
	select {
	case o.waiting <- struct{}{}:
	default:
	}
}

func (o *outbox) unread(chunk []byte) {
	o.mu.Lock()
	o.chunks = append([][]byte{chunk}, o.chunks...)
	o.size += len(chunk)
	o.mu.Unlock()
	select {
	case o.waiting <- struct{}{}:
	default:
	}
}

// next returns all pending output joined into one message, waiting if there is none.
func (o *outbox) next(ctx context.Context) ([]byte, error) {
	for {
		o.mu.Lock()
		if len(o.chunks) > 0 {
			joined := make([]byte, 0, o.size)
			for _, c := range o.chunks {
				joined = append(joined, c...)
			}
			o.chunks, o.size = nil, 0
			o.mu.Unlock()
			return joined, nil
		}
		o.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-o.waiting:
		}
	}
}
