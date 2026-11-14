import * as v from "valibot";
import { identifierSchema } from "./identifiers.ts";

/**
 * The relay's view of the conversation: routing fields plus opaque encrypted boxes. Everything a host and viewer say
 * to each other travels inside `box`; the relay sees only the channel, sequence numbers, sizes and timing.
 */
export const MAX_BOX_LENGTH = 1024 * 1024;
const MAX_RELAY_FRAME_BYTES = MAX_BOX_LENGTH + 1024;

/** Text heartbeat answered by the relay without waking the Durable Object. */
export const HEARTBEAT_REQUEST = "ping";
export const HEARTBEAT_RESPONSE = "pong";
export const HEARTBEAT_INTERVAL_MILLISECONDS = 20_000;
export const HEARTBEAT_TIMEOUT_MILLISECONDS = 10_000;

/** WebSocket close codes with a meaning both peers rely on. */
export const closeCodes = {
    /** The viewer's device access was revoked or expired; do not reconnect with the same credential. */
    accessEnded: 4001,
    /** The host credential was replaced by revoke-all-access; the old host must not reconnect. */
    hostRevoked: 4002,
    /** Another host connection for the same Computer took over. */
    hostReplaced: 4003,
    /** The host rejected this viewer channel, for example because a box failed authentication. */
    channelRejected: 4004,
    /** The relay heard no heartbeat from the host for too long; a live host reconnects. */
    hostSilent: 4005,
} as const;

const sequenceSchema = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(Number.MAX_SAFE_INTEGER));
const boxSchema = v.pipe(v.string(), v.maxLength(MAX_BOX_LENGTH));

export const viewerToRelayFrameSchema = v.object({
    type: v.literal("frame"),
    seq: sequenceSchema,
    box: boxSchema,
});

export const relayToViewerFrameSchema = v.variant("type", [
    v.object({ type: v.literal("frame"), seq: sequenceSchema, box: boxSchema }),
    v.object({ type: v.literal("host.online") }),
    v.object({ type: v.literal("host.offline") }),
]);
export type RelayToViewerFrame = v.InferOutput<typeof relayToViewerFrameSchema>;

export const hostToRelayFrameSchema = v.variant("type", [
    v.object({ type: v.literal("frame"), channel: identifierSchema, seq: sequenceSchema, box: boxSchema }),
    v.object({ type: v.literal("channel.reject"), channel: identifierSchema }),
]);
export type HostToRelayFrame = v.InferOutput<typeof hostToRelayFrameSchema>;

export const relayToHostFrameSchema = v.variant("type", [
    v.object({ type: v.literal("viewer.left"), channel: identifierSchema }),
    v.object({ type: v.literal("frame"), channel: identifierSchema, seq: sequenceSchema, box: boxSchema }),
]);
export type RelayToHostFrame = v.InferOutput<typeof relayToHostFrameSchema>;

/** Decodes a JSON text frame as `unknown`, then validates it. Returns null for anything that is not a valid frame. */
export function decodeFrame<const TSchema extends v.GenericSchema>(
    schema: TSchema,
    data: unknown,
): v.InferOutput<TSchema> | null {
    if (typeof data !== "string" || data.length > MAX_RELAY_FRAME_BYTES) {
        return null;
    }
    let value: unknown;
    try {
        value = JSON.parse(data);
    } catch {
        return null;
    }
    const parsed = v.safeParse(schema, value);
    return parsed.success ? parsed.output : null;
}
