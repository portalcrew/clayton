import { decodeOpenCode2TranscriptRow, type OpenCodePartRow, opencodeMessages } from "virtual:clayton-orca-history";
import { ClaytonError, type FileClient } from "@clayton/client";
import type { HistorySession } from "./history-session.ts";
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

async function listOpenCodeSessions(
    table: "session" | "session_v2",
    files: FileClient,
    home: string,
    signal: AbortSignal,
) {
    const databases = await files.search(
        { path: `${home}/.local/share/opencode`, prefix: "opencode", suffix: ".db", depth: 0 },
        signal,
    );
    const sessions: HistorySession[] = [];
    let truncated = databases.truncated;
    let readDatabase = false;
    let lastFailure: ClaytonError | undefined;
    for (const database of databases.entries.slice(0, 8)) {
        const result = await files
            .selectSqlite(
                database.path,
                {
                    table,
                    columns: ["id", "title", "directory", "time_updated"],
                    filters: [],
                    order: { column: "time_updated", direction: "desc" },
                    limit: catalogLimit,
                    offset: 0,
                },
                signal,
            )
            .catch((error: unknown) => {
                if (error instanceof ClaytonError && error.code === "sqlite_unavailable") {
                    lastFailure = error;
                    return null;
                }
                throw error;
            });
        if (result === null) {
            continue;
        }
        readDatabase = true;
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
    if (!readDatabase && lastFailure !== undefined) {
        // The existing storage API reports missing tables and unreadable databases with the same code.
        const otherTable = table === "session" ? "session_v2" : "session";
        const otherVersion = await Promise.all(
            databases.entries.slice(0, 8).map((database) =>
                files
                    .selectSqlite(
                        database.path,
                        { table: otherTable, columns: ["id"], filters: [], limit: 1, offset: 0 },
                        signal,
                    )
                    .then(
                        () => true,
                        (error: unknown) => {
                            if (error instanceof ClaytonError && error.code === "sqlite_unavailable") {
                                return false;
                            }
                            throw error;
                        },
                    ),
            ),
        );
        if (!otherVersion.includes(true)) {
            throw lastFailure;
        }
    }
    return {
        truncated: truncated || databases.entries.length > 8 || sessions.length > catalogLimit,
        sessions: sessions.sort((a, b) => b.modified - a.modified).slice(0, catalogLimit),
    };
}

export const listOpenCodeHistory = listOpenCodeSessions.bind(null, "session");
export const listOpenCode2History = listOpenCodeSessions.bind(null, "session_v2");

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
    const partsByMessage = new Map<string, OpenCodePartRow[]>();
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
                if (typeof id !== "string" || (value !== null && typeof value !== "string")) {
                    continue;
                }
                const rows = partsByMessage.get(id) ?? [];
                // The projection reads content only; older OpenCode stores may have no part timestamps.
                rows.push({ message_id: id, time_updated: 0, data: value });
                partsByMessage.set(id, rows);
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
        const parts = partsByMessage.get(id) ?? [];
        rows.push(...opencodeMessages({ id, role, timestamp: null }, parts).map((message) => historyRow(message)));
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

export async function readOpenCode2History(
    files: FileClient,
    session: HistorySession,
    before: number,
    signal: AbortSignal,
) {
    const database = session.path.slice(0, session.path.lastIndexOf("#"));
    const page = await files.selectSqlite(
        database,
        {
            table: "session_message",
            columns: ["seq", "id", "type", "time_created", "time_updated", "data"],
            omitLargeText: ["data"],
            filters: [
                { column: "session_id", value: session.name },
                { column: "seq", value: before, compare: "before" },
            ],
            order: { column: "seq", direction: "desc" },
            limit: messageLimit,
            offset: 0,
        },
        signal,
    );
    const rows: TranscriptRow[] = [];
    for (const [cursor, id, type, created, updated, data] of page.rows.toReversed()) {
        if (
            typeof cursor !== "number" ||
            typeof id !== "string" ||
            typeof type !== "string" ||
            typeof created !== "number" ||
            typeof updated !== "number" ||
            (data !== null && typeof data !== "string")
        ) {
            continue;
        }
        const payload = jsonRecord(data);
        if (data !== null && payload === null) {
            continue;
        }
        const items = decodeOpenCode2TranscriptRow(
            { cursor, id, type, time_created: created, time_updated: updated, data },
            payload,
        );
        rows.push(...items.toReversed().map(({ message }) => historyRow(message)));
    }
    const cursor = page.rows.at(-1)?.[0];
    return { rows, offset: page.hasMore && typeof cursor === "number" ? cursor : 0 };
}
