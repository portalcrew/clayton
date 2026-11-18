import { ClaytonError, type FileClient, type SqliteHistoryProvider } from "@clayton/client";
import * as v from "valibot";
import type { HistorySession } from "./history-session.ts";
import { historyRow } from "./transcript.ts";

const text = v.string();
const block = v.variant("type", [
    v.object({ type: v.literal("text"), text, presentation: v.optional(text) }),
    v.object({ type: v.literal("tool-call"), name: text, input: v.unknown(), callId: v.optional(text) }),
    v.object({
        type: v.literal("tool-result"),
        output: text,
        isError: v.optional(v.boolean()),
        callId: v.optional(text),
    }),
    v.object({ type: v.literal("image-ref"), path: v.optional(text), url: v.optional(text), alt: v.optional(text) }),
    v.object({ type: v.literal("document-ref") }),
]);
const message = v.object({
    id: text,
    role: v.picklist(["user", "assistant", "tool", "reasoning", "system"]),
    blocks: v.array(v.unknown()),
    timestamp: v.nullable(v.number()),
    source: v.literal("transcript"),
});

async function metadata(files: FileClient, path: string, ids: readonly string[], signal: AbortSignal) {
    const registered = new Map<string, { title: string | null; project: string | null }>();
    for (let index = 0; index < ids.length; index += 40) {
        const values = ids.slice(index, index + 40);
        const result = await files
            .selectSqlite(
                path,
                {
                    table: "session",
                    columns: ["id", "title", "directory"],
                    omitLargeText: ["title", "directory"],
                    filters: [{ column: "id", values }],
                    limit: values.length,
                    offset: 0,
                },
                signal,
            )
            .catch((cause: unknown) => {
                if (cause instanceof ClaytonError && cause.code === "sqlite_unavailable") {
                    return null;
                }
                throw cause;
            });
        for (const [id, title, project] of result?.rows ?? []) {
            if (typeof id === "string") {
                registered.set(id, {
                    title: typeof title === "string" ? title : null,
                    project: typeof project === "string" ? project : null,
                });
            }
        }
    }
    return registered;
}

export const zcodeHistory = {
    supports: (files: FileClient) => files.canReadSqliteHistory("zcode"),
    async list(files: FileClient, home: string, signal: AbortSignal) {
        const reply = await files.readSqliteHistory("zcode", { kind: "list" }, signal);
        if (reply.kind !== "sqlite-history-catalog") {
            throw new ClaytonError("invalid_file_request", "The computer returned the wrong history response.");
        }
        const path = [home, ".zcode", "cli", "db", "db.sqlite"].join("/");
        const known = await metadata(
            files,
            path,
            reply.sessions.map(({ id }) => id),
            signal,
        );
        return {
            sessions: reply.sessions.map(({ id, modified }) => ({
                path: [path, "#", encodeURIComponent(id)].join(""),
                name: id,
                modified,
                project: known.get(id)?.project ?? null,
                title: known.get(id)?.title?.trim() || "Untitled session",
            })),
            truncated: reply.truncated,
        };
    },
    readPage: readPage.bind(null, "zcode"),
};

export const hermesHistory = {
    supports: (files: FileClient) => files.canReadSqliteHistory("hermes"),
    async list(files: FileClient, _home: string, signal: AbortSignal) {
        const reply = await files.readSqliteHistory("hermes", { kind: "list" }, signal);
        if (reply.kind !== "sqlite-history-catalog") {
            throw new ClaytonError("invalid_file_request", "The computer returned the wrong history response.");
        }
        return {
            sessions: reply.sessions.flatMap(({ id, title, project, modified, store }) =>
                store === undefined
                    ? []
                    : [
                          {
                              path: ["hermes", store, encodeURIComponent(id)].join(":"),
                              title: title?.trim() || "Untitled session",
                              name: id,
                              modified,
                              project: project ?? null,
                              sqliteStore: store,
                          },
                      ],
            ),
            truncated: reply.truncated,
        };
    },
    readPage: readPage.bind(null, "hermes"),
};

async function readPage(
    provider: SqliteHistoryProvider,
    files: FileClient,
    session: HistorySession,
    before: number,
    signal: AbortSignal,
) {
    const reply = await files.readSqliteHistory(
        provider,
        {
            kind: "page",
            session: session.name,
            ...(session.sqliteStore === undefined ? {} : { store: session.sqliteStore }),
            ...(before === Number.MAX_SAFE_INTEGER ? {} : { before }),
        },
        signal,
    );
    if (reply.kind !== "sqlite-history-page") {
        throw new ClaytonError("invalid_file_request", "The computer returned the wrong history response.");
    }
    const rows = reply.messages.flatMap((value) => {
        const parsed = v.safeParse(message, value);
        if (!parsed.success) {
            return [];
        }
        const blocks = parsed.output.blocks.flatMap((value) => {
            const decoded = v.safeParse(block, value);
            return decoded.success ? [decoded.output] : [];
        });
        return [historyRow({ ...parsed.output, blocks })];
    });
    return { rows, offset: reply.before ?? 0 };
}
