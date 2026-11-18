import type { Socket } from "node:net";
import { accessTermSchema, MAX_TERMINAL_COLUMNS, MAX_TERMINAL_ROWS } from "@clayton/client";
import * as v from "valibot";

/**
 * What `clayton` commands ask of the background host, over its local control endpoint. Every request is one JSON line
 * carrying the installation's control token. `attach` then turns the connection into a stream of JSON lines: host
 * messages one way, keystrokes and size changes the other.
 */
const sizeSchema = v.object({
    cols: v.pipe(v.number(), v.integer(), v.minValue(2), v.maxValue(MAX_TERMINAL_COLUMNS)),
    rows: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_TERMINAL_ROWS)),
});

export const controlRequestSchema = v.variant("kind", [
    v.object({ kind: v.literal("status") }),
    v.object({
        kind: v.literal("share"),
        relayOrigin: v.pipe(v.string(), v.url()),
        term: accessTermSchema,
        /** The program to start when no terminal is shared yet; a shared terminal keeps its program. */
        command: v.pipe(v.string(), v.minLength(1)),
        args: v.array(v.string()),
        cwd: v.string(),
        /** The environment of the `clayton share` that asked, for the program it starts. */
        env: v.record(v.string(), v.string()),
    }),
    v.object({
        kind: v.literal("manage"),
        initial: v.optional(v.object({ command: v.pipe(v.string(), v.minLength(1)), args: v.array(v.string()) })),
        relayOrigin: v.pipe(v.string(), v.url()),
        term: accessTermSchema,
        cwd: v.string(),
        env: v.record(v.string(), v.string()),
    }),
    v.object({ kind: v.literal("stop") }),
    /** Revokes all access through the host, so it never races the host's own credential rotation. */
    v.object({ kind: v.literal("revoke") }),
    v.object({ kind: v.literal("attach"), size: sizeSchema }),
]);
export type ControlRequest = v.InferOutput<typeof controlRequestSchema>;

export const attachInputSchema = v.variant("kind", [
    v.object({ kind: v.literal("input"), data: v.pipe(v.string(), v.maxLength(64 * 1024)) }),
    v.object({ kind: v.literal("resize"), size: sizeSchema }),
]);
export type AttachInput = v.InferOutput<typeof attachInputSchema>;

const sharingSchema = v.variant("kind", [
    v.object({ kind: v.literal("connecting") }),
    v.object({ kind: v.literal("connected") }),
    v.object({ kind: v.literal("reconnecting") }),
    v.object({ kind: v.literal("ended"), reason: v.picklist(["revoked", "replaced", "unauthorized"]) }),
]);
export type SharingState = v.InferOutput<typeof sharingSchema>;

const terminalStatusSchema = v.object({
    command: v.string(),
    args: v.array(v.string()),
    cwd: v.string(),
    relayOrigin: v.string(),
    startedAt: v.number(),
    sharing: sharingSchema,
    /** Browsers and agents with the terminal open. */
    viewers: v.number(),
    /** Local terminals attached with `clayton attach`. */
    attached: v.number(),
});
export type TerminalStatus = v.InferOutput<typeof terminalStatusSchema>;

export const controlResponseSchema = v.variant("kind", [
    v.object({
        kind: v.literal("status"),
        pid: v.number(),
        version: v.string(),
        terminal: v.nullable(terminalStatusSchema),
        managing: v.optional(v.boolean()),
    }),
    v.object({
        kind: v.literal("shared"),
        link: v.string(),
        expiresAt: v.number(),
        accessExpiresAt: v.nullable(v.number()),
        /** Whether this request started the program, rather than sharing the terminal already running. */
        started: v.boolean(),
        terminal: terminalStatusSchema,
        /** Something the person should know, such as the Computer having been registered again. */
        notice: v.optional(v.string()),
    }),
    v.object({
        kind: v.literal("managing"),
        link: v.string(),
        expiresAt: v.optional(v.number()),
        accessExpiresAt: v.optional(v.nullable(v.number())),
        initial: v.optional(v.object({ started: v.boolean(), status: terminalStatusSchema })),
    }),
    v.object({ kind: v.literal("revoked"), relays: v.number() }),
    v.object({ kind: v.literal("stopping") }),
    v.object({ kind: v.literal("attached") }),
    v.object({ kind: v.literal("error"), code: v.string(), message: v.string() }),
]);
export type ControlResponse = v.InferOutput<typeof controlResponseSchema>;

/** A request line is small, but `share` carries an environment and a stream line can carry a 64 KiB chunk, escaped. */
const MAX_LINE_LENGTH = 2 * 1024 * 1024;

/** Calls `onLine` with each JSON line the socket delivers; a line that is too long or not JSON ends the socket. */
export function readJsonLines(socket: Socket, onLine: (value: unknown) => void): void {
    let buffered = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
        buffered += chunk;
        for (let newline = buffered.indexOf("\n"); newline !== -1; newline = buffered.indexOf("\n")) {
            const line = buffered.slice(0, newline);
            buffered = buffered.slice(newline + 1);
            let value: unknown;
            try {
                value = JSON.parse(line);
            } catch {
                socket.destroy();
                return;
            }
            onLine(value);
            if (socket.destroyed) {
                return;
            }
        }
        if (buffered.length > MAX_LINE_LENGTH) {
            socket.destroy();
        }
    });
}

export function writeJsonLine(socket: Socket, value: unknown): void {
    if (!socket.destroyed && socket.writable) {
        socket.write(`${JSON.stringify(value)}\n`);
    }
}
