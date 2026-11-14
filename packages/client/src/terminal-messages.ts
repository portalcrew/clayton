import * as v from "valibot";
import { encryptionSecretSchema } from "./identifiers.ts";

/** Messages inside encrypted boxes. Only the host and authorized viewers can read them. */
const MAX_INPUT_LENGTH = 64 * 1024;
export const MAX_OUTPUT_CHUNK_LENGTH = 64 * 1024;
/** A snapshot longer than one chunk continues in `output` messages. */
export const MAX_SNAPSHOT_CHUNK_LENGTH = 64 * 1024;
export const MAX_TERMINAL_COLUMNS = 500;
export const MAX_TERMINAL_ROWS = 200;

const nonceSchema = encryptionSecretSchema;
const columnsSchema = v.pipe(v.number(), v.integer(), v.minValue(2), v.maxValue(MAX_TERMINAL_COLUMNS));
const rowsSchema = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_TERMINAL_ROWS));

const terminalSizeSchema = v.object({ cols: columnsSchema, rows: rowsSchema });
export type TerminalSize = v.InferOutput<typeof terminalSizeSchema>;

/**
 * A viewer opens with `hello`, the host answers with a fresh `challenge`, and the viewer proves it is live by echoing
 * the challenge in `ready`. The host accepts input only after `ready`, so recorded traffic cannot be replayed into a
 * later host process.
 */
export const viewerMessageSchema = v.variant("kind", [
    v.object({
        kind: v.literal("hello"),
        size: terminalSizeSchema,
        /**
         * An observer, such as an AI agent, never changes the terminal's size: it reads and types at the size the
         * people using the terminal chose. Hosts that predate this field treat every viewer as a participant.
         */
        passive: v.optional(v.boolean()),
    }),
    v.object({ kind: v.literal("ready"), challenge: nonceSchema }),
    v.object({ kind: v.literal("input"), data: v.pipe(v.string(), v.maxLength(MAX_INPUT_LENGTH)) }),
    v.object({ kind: v.literal("resize"), size: terminalSizeSchema }),
]);
export type ViewerMessage = v.InferOutput<typeof viewerMessageSchema>;

export const hostMessageSchema = v.variant("kind", [
    v.object({ kind: v.literal("challenge"), challenge: nonceSchema }),
    v.object({
        kind: v.literal("snapshot"),
        size: terminalSizeSchema,
        title: v.pipe(v.string(), v.maxLength(256)),
        data: v.pipe(v.string(), v.maxLength(MAX_SNAPSHOT_CHUNK_LENGTH)),
    }),
    v.object({ kind: v.literal("output"), data: v.pipe(v.string(), v.maxLength(MAX_OUTPUT_CHUNK_LENGTH)) }),
    v.object({ kind: v.literal("resized"), size: terminalSizeSchema }),
    v.object({ kind: v.literal("exited"), exitCode: v.pipe(v.number(), v.integer()) }),
]);
export type HostMessage = v.InferOutput<typeof hostMessageSchema>;
