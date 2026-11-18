import type { FileClient } from "@clayton/client";
import type { HistorySession } from "./history-session.ts";
import { openCodePart } from "./orca/opencode-parts.ts";
import type { NativeChatBlock } from "./orca/transcript-record.ts";
import { historyRow, record, type TranscriptRow } from "./transcript.ts";

const messageLimit = 20;
const partLimit = 200;
const catalogLimit = 200;

function jsonRecord(data: unknown): Record<string, unknown> | null {
    try {
        const value: unknown = typeof data === "string" ? JSON.parse(data) : null;
        return record(value) ? value : null;
    } catch {
        return null;
    }
}

export async function listOpenCodeHistory(files: FileClient, home: string, signal: AbortSignal) {
    const databases = await files.search(
        { path: `${home}/.local/share/opencode`, prefix: "opencode", suffix: ".db", depth: 0 },
        signal,
    );
    const sessions: HistorySession[] = [];
    let truncated = databases.truncated;
    for (const database of databases.entries.slice(0, 8)) {
        const result = await files.selectSqlite(
            database.path,
            {
                table: "session",
                columns: ["id", "title", "directory", "time_updated"],
                filters: [],
                order: { column: "time_updated", direction: "desc" },
                limit: catalogLimit,
                offset: 0,
            },
            signal,
        );
        truncated ||= result.hasMore;
        for (const [id, title, directory, modified] of result.rows) {
            if (typeof id === "string") {
                sessions.push({
                    path: `${database.path}#${encodeURIComponent(id)}`,
                    name: id,
                    project: typeof directory === "string" ? directory : null,
                    title: typeof title === "string" && title.trim() ? title : "Untitled session",
                    modified: typeof modified === "number" ? modified : database.modified,
                });
            }
        }
    }
    return {
        truncated: truncated || databases.entries.length > 8 || sessions.length > catalogLimit,
        sessions: sessions.sort((a, b) => b.modified - a.modified).slice(0, catalogLimit),
    };
}

export async function readOpenCodeHistory(
    files: FileClient,
    session: HistorySession,
    before: number,
    signal: AbortSignal,
) {
    const database = session.path.slice(0, session.path.lastIndexOf("#"));
    // Orca v1 selects rows below the previous rowid, reads them newest-first, then reverses for display.
    const messages = await files.selectSqlite(
        database,
        {
            table: "message",
            columns: ["rowid", "id", "data"],
            omitLargeText: ["data"],
            filters: [
                { column: "session_id", value: session.name },
                { column: "rowid", value: before, compare: "before" },
            ],
            order: { column: "rowid", direction: "desc" },
            limit: messageLimit,
            offset: 0,
        },
        signal,
    );
    const ids = messages.rows.flatMap(([, id]) => (typeof id === "string" && id.length <= 512 ? [id] : []));
    const partsByMessage = new Map<string, NativeChatBlock[]>();
    let partsTruncated = false;
    let partOffset = 0;
    if (ids.length > 0) {
        for (let batch = 0; batch < 8; batch++) {
            const parts = await files.selectSqlite(
                database,
                {
                    table: "part",
                    columns: ["message_id", "data"],
                    omitLargeText: ["data"],
                    filters: [
                        { column: "session_id", value: session.name },
                        { column: "message_id", values: ids },
                    ],
                    order: { column: "rowid", direction: "asc" },
                    limit: partLimit,
                    offset: partOffset,
                },
                signal,
            );
            for (const [id, value] of parts.rows) {
                if (typeof id !== "string") {
                    continue;
                }
                const part = jsonRecord(value);
                const blocks = partsByMessage.get(id) ?? [];
                if (part !== null) {
                    blocks.push(...openCodePart(part));
                } else if (value === null) {
                    blocks.push({ type: "text", text: "A saved message part was too large to read." });
                }
                partsByMessage.set(id, blocks);
            }
            partsTruncated = parts.hasMore;
            if (!parts.hasMore) {
                break;
            }
            partOffset += parts.rows.length;
        }
    }

    const rows: TranscriptRow[] = [];
    for (const [, id, data] of messages.rows.toReversed()) {
        if (typeof id === "string" && data === null) {
            rows.push({
                id,
                role: "system",
                blocks: [{ kind: "summary", text: "A saved message was too large to read." }],
            });
            continue;
        }
        const payload = jsonRecord(data);
        const role = payload?.["role"];
        if (typeof id !== "string" || (role !== "user" && role !== "assistant")) {
            continue;
        }
        const blocks = partsByMessage.get(id);
        if (blocks !== undefined && blocks.length > 0) {
            rows.push(historyRow({ id, role, blocks, timestamp: null, source: "transcript" }));
        }
    }
    if (partsTruncated) {
        rows.push({
            id: `parts-omitted:${before}`,
            role: "system",
            blocks: [{ kind: "summary", text: "Additional message parts were omitted." }],
        });
    }
    const previous = messages.rows.at(-1)?.[0];
    return { rows, offset: messages.hasMore && typeof previous === "number" ? previous : 0 };
}
