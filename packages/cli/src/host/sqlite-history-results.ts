import { realpath, stat } from "node:fs/promises";
import type { SqliteHistoryResult } from "@clayton/client";

export const historyCatalogLimit = 200;
export const historyReplyBytes = 96 * 1024;

export async function regularDatabasePath(requested: string): Promise<string | null> {
    try {
        const path = await realpath(requested);
        return (await stat(path)).isFile() ? path : null;
    } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") {
            return null;
        }
        throw error;
    }
}

export function visibleHistoryPage(
    messages: unknown[],
    before: number | null,
): Extract<SqliteHistoryResult, { kind: "sqlite-history-page" }> {
    return { kind: "sqlite-history-page", messages, before };
}
