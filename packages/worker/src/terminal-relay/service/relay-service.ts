import {
    closeCodes,
    decodeFrame,
    HEARTBEAT_REQUEST,
    HEARTBEAT_RESPONSE,
    hostToRelayFrameSchema,
    type RelayToHostFrame,
    type RelayToViewerFrame,
    viewerToRelayFrameSchema,
} from "@clayton/client";
import * as v from "valibot";
import { RelayError } from "../../contracts/relay-error.ts";

/** What a hibernated socket remembers about itself. */
const attachmentSchema = v.variant("role", [
    // Sockets accepted before liveness checks carry no connection time; they count as connected at the first check.
    v.object({ role: v.literal("host"), connectedAt: v.optional(v.number()) }),
    v.object({
        role: v.literal("viewer"),
        channel: v.string(),
        deviceId: v.string(),
        accessExpiresAt: v.number(),
    }),
]);
type Attachment = v.InferOutput<typeof attachmentSchema>;

const HOST_TAG = "host";
const VIEWER_TAG = "viewer";
const channelTag = (channel: string) => `channel:${channel}`;
const deviceTag = (deviceId: string) => `device:${deviceId}`;

/**
 * Routes encrypted boxes between the Computer's host socket and its viewer sockets. The relay authenticates sockets
 * and enforces access lifetimes; it cannot read what the host and viewers say to each other.
 */
export class RelayService {
    readonly #ctx: DurableObjectState;
    readonly #now: () => number;
    readonly #hostSilenceLimit: number;

    /**
     * `hostSilenceLimit` is how long a host may go without a heartbeat. Hosts send one every 20 seconds, so a host
     * silent for longer than the limit has lost its connection without closing it; viewers must not keep waiting.
     */
    constructor(ctx: DurableObjectState, now: () => number, hostSilenceLimit: number) {
        this.#ctx = ctx;
        this.#now = now;
        this.#hostSilenceLimit = hostSilenceLimit;
        // Heartbeats are answered by the runtime without waking a hibernated object.
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_REQUEST, HEARTBEAT_RESPONSE));
    }

    readonly acceptHost = async (): Promise<Response> => {
        for (const previous of this.#ctx.getWebSockets(HOST_TAG)) {
            previous.close(closeCodes.hostReplaced, "Another host connection took over");
        }
        const { 0: client, 1: server } = new WebSocketPair();
        this.#ctx.acceptWebSocket(server, [HOST_TAG]);
        const connectedAt = this.#now();
        server.serializeAttachment({ role: "host", connectedAt } satisfies Attachment);
        this.#broadcastToViewers({ type: "host.online" });
        await this.#checkBy(connectedAt + this.#hostSilenceLimit);
        return new Response(null, { status: 101, webSocket: client });
    };

    readonly acceptViewer = async (channel: string, deviceId: string, accessExpiresAt: number): Promise<Response> => {
        if (this.#ctx.getWebSockets(channelTag(channel)).length > 0) {
            throw new RelayError("invalid_request");
        }
        const { 0: client, 1: server } = new WebSocketPair();
        this.#ctx.acceptWebSocket(server, [VIEWER_TAG, channelTag(channel), deviceTag(deviceId)]);
        server.serializeAttachment({ role: "viewer", channel, deviceId, accessExpiresAt } satisfies Attachment);
        send(server, { type: this.#hostSocket() === undefined ? "host.offline" : "host.online" });
        await this.#checkBy(accessExpiresAt);
        return new Response(null, { status: 101, webSocket: client });
    };

    readonly receive = (socket: WebSocket, data: string | ArrayBuffer): void => {
        const attachment = readAttachment(socket);
        if (attachment === null) {
            socket.close(1011, "Unknown socket");
            return;
        }
        switch (attachment.role) {
            case "host": {
                const frame = decodeFrame(hostToRelayFrameSchema, data);
                if (frame === null) {
                    socket.close(1002, "Invalid frame");
                    return;
                }
                const viewer = this.#ctx.getWebSockets(channelTag(frame.channel))[0];
                if (viewer === undefined) {
                    return;
                }
                switch (frame.type) {
                    case "frame":
                        send(viewer, { type: "frame", seq: frame.seq, box: frame.box });
                        return;
                    case "channel.reject":
                        viewer.close(closeCodes.channelRejected, "The host rejected this channel");
                        return;
                    default:
                        frame satisfies never;
                        return;
                }
            }
            case "viewer": {
                const frame = decodeFrame(viewerToRelayFrameSchema, data);
                if (frame === null) {
                    socket.close(1002, "Invalid frame");
                    return;
                }
                if (attachment.accessExpiresAt <= this.#now()) {
                    socket.close(closeCodes.accessEnded, "Access ended");
                    return;
                }
                const host = this.#hostSocket();
                if (host !== undefined) {
                    send(host, { type: "frame", channel: attachment.channel, seq: frame.seq, box: frame.box });
                }
                return;
            }
            default:
                attachment satisfies never;
                return;
        }
    };

    readonly closed = (
        socket: WebSocket,
        outcome: { readonly kind: "socket_closed"; readonly code: number } | { readonly kind: "socket_error" },
    ): void => {
        const attachment = readAttachment(socket);
        if (attachment?.role === "host") {
            if (outcome.kind === "socket_error" || outcome.code !== 1000) {
                console.info(JSON.stringify({ event: "relay_host_disconnected", ...outcome }));
            }
            if (this.#hostSocket() === undefined) {
                this.#broadcastToViewers({ type: "host.offline" });
            }
            return;
        }
        if (attachment?.role === "viewer") {
            const host = this.#hostSocket();
            if (host !== undefined) {
                send(host, { type: "viewer.left", channel: attachment.channel });
            }
        }
    };

    /** Closes every viewer socket of a device whose access just ended. */
    readonly endDevice = (deviceId: string): void => {
        for (const viewer of this.#ctx.getWebSockets(deviceTag(deviceId))) {
            viewer.close(closeCodes.accessEnded, "Access was ended");
        }
    };

    /** Ends every viewer socket and the current host socket after the Computer's access was revoked. */
    readonly endAllAccess = (): void => {
        for (const viewer of this.#ctx.getWebSockets(VIEWER_TAG)) {
            viewer.close(closeCodes.accessEnded, "Access was revoked");
        }
        for (const host of this.#ctx.getWebSockets(HOST_TAG)) {
            host.close(closeCodes.hostRevoked, "The Computer credential was replaced");
        }
    };

    /**
     * Closes viewer sockets whose device access has expired and host sockets that went silent, then schedules the next
     * check for whichever comes due first.
     */
    readonly checkConnections = async (): Promise<void> => {
        const now = this.#now();
        let next = Number.POSITIVE_INFINITY;
        for (const host of this.#ctx.getWebSockets(HOST_TAG)) {
            const attachment = readAttachment(host);
            if (attachment?.role !== "host" || host.readyState !== WebSocket.OPEN) {
                continue;
            }
            const heartbeat = this.#ctx.getWebSocketAutoResponseTimestamp(host)?.getTime() ?? 0;
            const lastHeard = Math.max(heartbeat, attachment.connectedAt ?? now);
            if (now - lastHeard >= this.#hostSilenceLimit) {
                console.info(JSON.stringify({ event: "relay_host_silent", silenceMs: now - lastHeard }));
                host.close(closeCodes.hostSilent, "No heartbeat from the host");
                // A silent peer may never answer the close, so viewers hear now rather than on its close event.
                if (this.#hostSocket() === undefined) {
                    this.#broadcastToViewers({ type: "host.offline" });
                }
            } else {
                next = Math.min(next, lastHeard + this.#hostSilenceLimit);
            }
        }
        for (const viewer of this.#ctx.getWebSockets(VIEWER_TAG)) {
            const attachment = readAttachment(viewer);
            if (attachment?.role !== "viewer") {
                continue;
            }
            if (attachment.accessExpiresAt <= now) {
                viewer.close(closeCodes.accessEnded, "Access expired");
            } else {
                next = Math.min(next, attachment.accessExpiresAt);
            }
        }
        if (Number.isFinite(next)) {
            await this.#ctx.storage.setAlarm(next);
        }
    };

    /** Makes sure the connection check runs no later than `at`. */
    async #checkBy(at: number): Promise<void> {
        const alarm = await this.#ctx.storage.getAlarm();
        if (alarm === null || at < alarm) {
            await this.#ctx.storage.setAlarm(at);
        }
    }

    #hostSocket(): WebSocket | undefined {
        return this.#ctx.getWebSockets(HOST_TAG).find((socket) => socket.readyState === WebSocket.OPEN);
    }

    #broadcastToViewers(frame: RelayToViewerFrame): void {
        for (const viewer of this.#ctx.getWebSockets(VIEWER_TAG)) {
            send(viewer, frame);
        }
    }
}

function readAttachment(socket: WebSocket): Attachment | null {
    const parsed = v.safeParse(attachmentSchema, socket.deserializeAttachment());
    return parsed.success ? parsed.output : null;
}

function send(socket: WebSocket, frame: RelayToViewerFrame | RelayToHostFrame): void {
    try {
        socket.send(JSON.stringify(frame));
    } catch {
        // A socket closing concurrently cannot receive; its close handler reports the departure.
    }
}
