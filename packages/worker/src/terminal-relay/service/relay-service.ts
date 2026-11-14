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
    v.object({ role: v.literal("host") }),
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

    constructor(ctx: DurableObjectState, now: () => number) {
        this.#ctx = ctx;
        this.#now = now;
        // Heartbeats are answered by the runtime without waking a hibernated object.
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_REQUEST, HEARTBEAT_RESPONSE));
    }

    readonly acceptHost = (): Response => {
        for (const previous of this.#ctx.getWebSockets(HOST_TAG)) {
            previous.close(closeCodes.hostReplaced, "Another host connection took over");
        }
        const { 0: client, 1: server } = new WebSocketPair();
        this.#ctx.acceptWebSocket(server, [HOST_TAG]);
        server.serializeAttachment({ role: "host" } satisfies Attachment);
        this.#broadcastToViewers({ type: "host.online" });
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
        const alarm = await this.#ctx.storage.getAlarm();
        if (alarm === null || accessExpiresAt < alarm) {
            await this.#ctx.storage.setAlarm(accessExpiresAt);
        }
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

    readonly closed = (socket: WebSocket): void => {
        const attachment = readAttachment(socket);
        if (attachment?.role === "host") {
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

    /** Closes viewer sockets whose device access has expired and schedules the next expiry. */
    readonly expireViewers = async (): Promise<void> => {
        const now = this.#now();
        let next = Number.POSITIVE_INFINITY;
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
