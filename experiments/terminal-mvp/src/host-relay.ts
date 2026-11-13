import { DurableObject } from "cloudflare:workers";
import { MAX_OUTPUT_MESSAGE_BYTES, type ViewerNotice, parseViewerCommand } from "./protocol";

type SocketRole = "agent" | "viewer";

/** Recent terminal output replayed to a viewer when it joins. */
const REPLAY_BYTES = 128 * 1024;

/**
 * One relay per shared Linux host.
 *
 * - The host agent holds one WebSocket ("agent"). Binary messages are PTY output;
 *   viewer commands (keyboard input, resize) flow back to it as JSON text.
 * - Each browser holds one WebSocket ("viewer"). It receives PTY output as binary
 *   messages and agent status notices as JSON text, and sends commands as JSON text.
 *
 * Sockets use the hibernation API. The replay buffer lives in memory only; after an
 * eviction a new viewer starts from a blank screen, and its resize makes full-screen
 * programs redraw.
 */
export class HostRelay extends DurableObject<Env> {
    private replay: Uint8Array[] = [];
    private replayBytes = 0;

    override async fetch(request: Request): Promise<Response> {
        const role = new URL(request.url).pathname.split("/").at(-1);
        if (role !== "agent" && role !== "viewer") return new Response("not found", { status: 404 });
        if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
            return new Response("expected websocket", { status: 426 });
        }
        return this.acceptSocket(role);
    }

    private acceptSocket(role: SocketRole): Response {
        const { 0: client, 1: server } = new WebSocketPair();
        if (role === "agent") {
            // A newly connected agent replaces the old one (e.g. after a network change).
            for (const old of this.ctx.getWebSockets("agent")) old.close(4000, "replaced by a newer agent connection");
        }
        this.ctx.acceptWebSocket(server, [role]);
        if (role === "agent") {
            this.notifyViewers({ type: "agent", online: true });
        } else {
            server.send(JSON.stringify({ type: "agent", online: this.ctx.getWebSockets("agent").length > 0 } satisfies ViewerNotice));
            for (const chunk of this.replay) server.send(chunk);
        }
        return new Response(null, { status: 101, webSocket: client });
    }

    override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
        const role = this.ctx.getTags(ws)[0];
        if (role === "agent") {
            if (typeof message === "string" || message.byteLength === 0 || message.byteLength > MAX_OUTPUT_MESSAGE_BYTES) return;
            const output = new Uint8Array(message);
            this.remember(output);
            for (const viewer of this.ctx.getWebSockets("viewer")) this.sendQuietly(viewer, output);
        } else if (role === "viewer") {
            if (typeof message !== "string") return;
            const command = parseViewerCommand(message);
            if (!command) return;
            const payload = JSON.stringify(command);
            for (const agent of this.ctx.getWebSockets("agent")) this.sendQuietly(agent, payload);
        }
    }

    override webSocketClose(ws: WebSocket, code: number, reason: string): void {
        try {
            // 1005/1006 are reserved and cannot be sent back.
            ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
        } catch {
            // Already closed.
        }
        if (this.ctx.getTags(ws)[0] === "agent" && this.ctx.getWebSockets("agent").every((socket) => socket === ws)) {
            this.notifyViewers({ type: "agent", online: false });
        }
    }

    override webSocketError(ws: WebSocket): void {
        this.webSocketClose(ws, 1011, "socket error");
    }

    private remember(output: Uint8Array): void {
        this.replay.push(output);
        this.replayBytes += output.byteLength;
        while (this.replayBytes > REPLAY_BYTES && this.replay.length > 1) {
            const dropped = this.replay.shift();
            if (dropped) this.replayBytes -= dropped.byteLength;
        }
    }

    private notifyViewers(notice: ViewerNotice): void {
        const payload = JSON.stringify(notice);
        for (const viewer of this.ctx.getWebSockets("viewer")) this.sendQuietly(viewer, payload);
    }

    private sendQuietly(ws: WebSocket, payload: string | Uint8Array): void {
        try {
            ws.send(payload);
        } catch {
            // The socket is closing; webSocketClose cleans it up.
        }
    }
}
