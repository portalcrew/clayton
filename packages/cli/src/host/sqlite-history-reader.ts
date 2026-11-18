import { homedir } from "node:os";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import {
    listOpenCodeSqliteSessions,
    readOpenCodeTranscriptPage,
    splitOpenCodeSqliteCandidate,
} from "virtual:clayton-orca-sqlite";
import { type FileRequest, fileRequestSchema, type SqliteHistoryResult } from "@clayton/client";
import { safeParse } from "valibot";

import { readHermesHistory } from "./sqlite-history-hermes.ts";
import {
    historyCatalogLimit,
    historyReplyBytes,
    regularDatabasePath,
    visibleHistoryPage,
} from "./sqlite-history-results.ts";

type Request = Extract<FileRequest, { operation: "sqlite-history" }>;
async function catalog(dbPath: string | null, provider: "zcode"): Promise<SqliteHistoryResult> {
    const issues: unknown[] = [];
    const candidates =
        dbPath === null
            ? []
            : await listOpenCodeSqliteSessions({
                  dbPaths: [dbPath],
                  limit: historyCatalogLimit + 1,
                  agent: provider,
                  issues,
              });
    if (issues.length > 0) {
        throw new Error("Could not list agent sessions");
    }
    const sessions = candidates.slice(0, historyCatalogLimit).flatMap(({ file }) => {
        const candidate = splitOpenCodeSqliteCandidate(file.path, provider);
        return candidate !== null && candidate.sessionId.length <= 512
            ? [{ id: candidate.sessionId, modified: file.mtimeMs }]
            : [];
    });
    return { kind: "sqlite-history-catalog", sessions, truncated: candidates.length > historyCatalogLimit };
}

function page(
    dbPath: string | null,
    provider: "zcode",
    read: Extract<Request["read"], { kind: "page" }>,
): SqliteHistoryResult {
    if (dbPath !== null) {
        let limit = 20;
        for (;;) {
            const result = readOpenCodeTranscriptPage({
                dbPath,
                sessionId: read.session,
                agent: provider,
                limit,
                ...(read.before === undefined ? {} : { beforeMessageRowId: read.before }),
            });
            if (result === null) {
                break;
            }
            const messages = result.items.map(({ message }) => message);
            const reply = {
                kind: "sqlite-history-page" as const,
                messages,
                before: result.hasMore ? result.beforeMessageRowId : null,
            };
            if (messages.length <= 200 && Buffer.byteLength(JSON.stringify(reply)) <= historyReplyBytes) {
                return reply;
            }
            if (limit === 1) {
                throw new Error("A transcript message exceeds the response limit");
            }
            limit = Math.max(1, Math.floor(limit / 2));
        }
    }
    return visibleHistoryPage([], null);
}

const request = safeParse(fileRequestSchema, workerData);
if (request.success && request.output.operation === "sqlite-history") {
    const { provider, read } = request.output;
    if (provider === "hermes") {
        parentPort?.postMessage(await readHermesHistory(read));
    } else {
        const path = await regularDatabasePath(join(homedir(), ".zcode", "cli", "db", "db.sqlite"));
        parentPort?.postMessage(read.kind === "list" ? await catalog(path, provider) : page(path, provider, read));
    }
}
