import * as v from "valibot";
import { identifierSchema } from "./identifiers.ts";

export const FILE_EXPLORER_FEATURE = "file-explorer-v1";
export const FILE_CHUNK_BYTES = 192 * 1024;
export const MAX_FILE_BYTES = 32 * 1024 * 1024;
const path = v.pipe(
    v.string(),
    v.maxLength(32768),
    v.check((value) => !value.includes("\0")),
);
const integer = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_FILE_BYTES));
const hash = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/u));
const data = v.pipe(v.string(), v.maxLength((FILE_CHUNK_BYTES * 4) / 3));
export const executableQuerySchema = v.object({
    location: v.picklist(["path", "system", "programs", "unix"]),
    relative: v.pipe(
        v.string(),
        v.maxLength(160),
        v.regex(/^[\w.-]+(?:[ ][\w.-]+)*(?:\/[\w.-]+(?:[ ][\w.-]+)*)*$/u),
        v.check((name) => name.split("/").every((part) => part !== "." && part !== ".." && !part.endsWith("."))),
    ),
});
export type ExecutableQuery = v.InferOutput<typeof executableQuerySchema>;
const historyRoot = v.pipe(v.string(), v.regex(/^[a-z][a-z0-9-]{0,29}$/u));
const historyPart = v.pipe(
    v.string(),
    v.minLength(1),
    v.maxLength(255),
    v.check((part) => part !== "." && part !== ".." && !/[\\/\0:]/u.test(part)),
);
const historyPath = v.pipe(v.array(historyPart), v.minLength(1), v.maxLength(5));
const bytePosition = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const historyEntry = v.object({ parts: historyPath, modified: v.number() });
export type HistoryEntry = v.InferOutput<typeof historyEntry>;
export const historyRootsSchema = v.pipe(v.array(historyRoot), v.maxLength(8));
export const fileRequestSchema = v.variant("operation", [
    v.object({ operation: v.literal("history-list"), root: historyRoot }),
    v.object({
        operation: v.literal("history-read"),
        root: historyRoot,
        parts: historyPath,
        before: v.optional(bytePosition),
    }),
    v.object({
        operation: v.literal("probe-executables"),
        queries: v.pipe(v.array(executableQuerySchema), v.minLength(1), v.maxLength(32)),
    }),
    v.object({
        operation: v.literal("list"),
        path,
        offset: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(1_000_000))),
    }),
    v.object({
        operation: v.literal("upload"),
        id: identifierSchema,
        directory: path,
        name: v.pipe(v.string(), v.minLength(1), v.maxLength(255)),
        size: integer,
        hash,
    }),
    v.object({ operation: v.literal("write"), id: identifierSchema, offset: integer, data }),
    v.object({ operation: v.literal("commit"), id: identifierSchema }),
    v.object({ operation: v.literal("download"), id: identifierSchema, path }),
    v.object({ operation: v.literal("read"), id: identifierSchema, offset: integer }),
    v.object({ operation: v.literal("cancel"), id: identifierSchema }),
]);
export type FileRequest = v.InferOutput<typeof fileRequestSchema>;
const fileEntrySchema = v.object({
    name: v.pipe(v.string(), v.maxLength(1024)),
    path,
    kind: v.picklist(["directory", "file", "other"]),
    size: v.pipe(v.number(), v.minValue(0)),
});
export type FileEntry = v.InferOutput<typeof fileEntrySchema>;
const fileResultSchema = v.variant("kind", [
    v.object({
        kind: v.literal("history-index"),
        sessions: v.pipe(v.array(historyEntry), v.maxLength(200)),
        truncated: v.boolean(),
    }),
    v.object({ kind: v.literal("history-page"), offset: bytePosition, data }),

    v.object({
        kind: v.literal("directory"),
        path,
        parent: path,
        entries: v.pipe(v.array(fileEntrySchema), v.maxLength(500)),
        next: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(1_000_000))),
    }),
    v.object({ kind: v.literal("executables"), found: v.pipe(v.array(v.boolean()), v.maxLength(32)) }),
    v.object({ kind: v.literal("accepted") }),
    v.object({ kind: v.literal("saved"), path }),
    v.object({ kind: v.literal("file"), name: v.pipe(v.string(), v.maxLength(1024)), size: integer }),
    v.object({ kind: v.literal("chunk"), offset: integer, data, hash: v.optional(hash) }),
    v.object({
        kind: v.literal("error"),
        code: v.pipe(v.string(), v.maxLength(64)),
        message: v.pipe(v.string(), v.maxLength(512)),
    }),
]);
export type FileResult = v.InferOutput<typeof fileResultSchema>;
export type DirectoryListing = Extract<FileResult, { readonly kind: "directory" }>;
export const fileRequestMessageSchema = v.object({
    kind: v.literal("files.request"),
    requestId: identifierSchema,
    request: fileRequestSchema,
});
export const fileReplyMessageSchema = v.object({
    kind: v.literal("files.reply"),
    requestId: identifierSchema,
    result: fileResultSchema,
});
export type FileReply = v.InferOutput<typeof fileReplyMessageSchema>;
