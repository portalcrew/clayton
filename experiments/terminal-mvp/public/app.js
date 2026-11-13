import { FitAddon } from "/vendor/addon-fit.mjs";
import { Terminal } from "/vendor/xterm.mjs";

const MAX_INPUT_CHARS = 64 * 1024;
const RECONNECT_MAX_MS = 10_000;

// Host and token live in the URL fragment, which the browser never sends to the server.
const params = new URLSearchParams(location.hash.slice(1));
const host = params.get("host");
const token = params.get("token");

if (!host || !token) {
    showConnectForm();
} else {
    startSession(host, token);
}

function showConnectForm() {
    const form = document.getElementById("connect");
    form.hidden = false;
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        const data = new FormData(form);
        location.hash = new URLSearchParams({ host: data.get("host"), token: data.get("token") }).toString();
        location.reload();
    });
}

function startSession(host, token) {
    document.getElementById("session").hidden = false;
    document.getElementById("host-name").textContent = host;
    document.title = `${host} · Clayton`;
    const status = document.getElementById("status");
    const setStatus = (text, state) => {
        status.textContent = text;
        status.dataset.state = state;
    };

    const term = new Terminal({
        cursorBlink: true,
        scrollback: 5000,
        fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace',
        fontSize: 14,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(document.getElementById("terminal"));
    fit.fit();
    term.focus();

    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${scheme}//${location.host}/api/hosts/${encodeURIComponent(host)}/viewer?token=${encodeURIComponent(token)}`;
    let socket = null;
    let retryMs = 500;

    const send = (command) => {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(command));
    };
    const sendResize = () => send({ type: "resize", cols: term.cols, rows: term.rows });

    const connect = () => {
        setStatus("connecting…", "connecting");
        const ws = new WebSocket(url);
        ws.binaryType = "arraybuffer";
        socket = ws;
        ws.addEventListener("open", () => {
            retryMs = 500;
            // The relay replays recent output on join; start from a clean screen so it is not duplicated.
            term.reset();
            sendResize();
        });
        ws.addEventListener("message", (event) => {
            if (typeof event.data === "string") {
                const notice = JSON.parse(event.data);
                if (notice.type === "agent") {
                    if (notice.online) {
                        setStatus("online", "online");
                        sendResize();
                    } else {
                        setStatus("host offline", "offline");
                    }
                }
                return;
            }
            term.write(new Uint8Array(event.data));
        });
        ws.addEventListener("close", () => {
            if (socket !== ws) return;
            setStatus(`disconnected, retrying in ${Math.round(retryMs / 1000)}s`, "offline");
            setTimeout(connect, retryMs);
            retryMs = Math.min(retryMs * 2, RECONNECT_MAX_MS);
        });
    };

    term.onData((data) => {
        for (let i = 0; i < data.length; i += MAX_INPUT_CHARS) {
            send({ type: "input", data: data.slice(i, i + MAX_INPUT_CHARS) });
        }
    });
    term.onResize(sendResize);
    new ResizeObserver(() => fit.fit()).observe(document.getElementById("terminal"));

    connect();
}
