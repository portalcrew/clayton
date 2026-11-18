import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
    displayedMessages,
    getHermesHome,
    HERMES_PROFILE_NAME,
    hermesChatMessages,
    hermesProfileRoot,
    listHermesSqliteSessions,
    parseHermesSqliteSession,
    readHermesConversation,
    readHermesSchema,
    readMessageBodies,
    readMessageIdentities,
    readOpenCodeDatabase,
    splitOpenCodeSqliteCandidate,
} from "virtual:clayton-orca-sqlite";
import type { SqliteHistoryRead, SqliteHistoryResult } from "@clayton/client";
import {
    historyCatalogLimit,
    historyReplyBytes,
    regularDatabasePath,
    visibleHistoryPage,
} from "./sqlite-history-results.ts";

const defaultStore = "default";
const profilesLimit = 32;

async function catalog(root: string): Promise<SqliteHistoryResult> {
    const profiles = await readdir(join(root, "profiles"), { withFileTypes: true }).catch((cause: unknown) => {
        if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") {
            return [];
        }
        throw cause;
    });
    const names = profiles
        .filter(({ name }) => name !== defaultStore && HERMES_PROFILE_NAME.test(name))
        .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
        .map(({ name }) => name)
        .sort();
    const stores = new Map<string, string>();
    for (const name of [defaultStore, ...names.slice(0, profilesLimit)]) {
        const path = await storePath(root, name);
        if (path !== null && !stores.has(path)) {
            stores.set(path, name);
        }
    }

    const issues: unknown[] = [];
    const candidates = listHermesSqliteSessions({
        dbPaths: [...stores.keys()],
        limit: historyCatalogLimit + 1,
        issues,
    });
    if (issues.length > 0 && candidates.length === 0) {
        throw new Error("Could not list Hermes sessions");
    }
    const sessions: Extract<SqliteHistoryResult, { kind: "sqlite-history-catalog" }>["sessions"] = [];
    let truncated = names.length > profilesLimit || candidates.length > historyCatalogLimit || issues.length > 0;
    let bytes = 0;
    for (const { file } of candidates.slice(0, historyCatalogLimit)) {
        const candidate = splitOpenCodeSqliteCandidate(file.path, "hermes");
        if (candidate === null || candidate.sessionId.length > 512) {
            continue;
        }
        const store = stores.get(candidate.dbPath);
        if (store === undefined) {
            continue;
        }
        const metadata = parseHermesSqliteSession({
            dbPath: candidate.dbPath,
            sessionId: candidate.sessionId,
            platform: process.platform,
        });
        if (metadata === null) {
            continue;
        }
        const row = {
            id: candidate.sessionId,
            modified: file.mtimeMs,
            store,
            title: metadata.title.slice(0, 160),
            ...(metadata.cwd === null || metadata.cwd.length > 4096 ? {} : { project: metadata.cwd }),
        };
        bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
        if (bytes > historyReplyBytes - 1024) {
            truncated = true;
            break;
        }
        sessions.push(row);
    }
    return { kind: "sqlite-history-catalog", sessions, truncated };
}

async function storePath(root: string, name: string): Promise<string | null> {
    if (!HERMES_PROFILE_NAME.test(name)) {
        return null;
    }
    const home = name === defaultStore ? root : join(root, "profiles", name);
    return regularDatabasePath(join(home, "state.db"));
}

function page(path: string, request: Extract<SqliteHistoryRead, { kind: "page" }>): SqliteHistoryResult {
    return readOpenCodeDatabase({
        dbPath: path,
        read: (db) => {
            const schema = readHermesSchema(db, path);
            const conversation = schema && readHermesConversation(db, schema, request.session);
            if (!schema || !conversation) {
                return visibleHistoryPage([], null);
            }
            const newestFirst = displayedMessages(readMessageIdentities(db, schema, conversation)).toReversed();
            const previous = request.before;
            const index = previous === undefined ? -1 : newestFirst.findIndex(({ id }) => id === previous);
            if (previous !== undefined && index === -1) {
                throw new Error("The Hermes history changed while loading older messages");
            }
            const first = index + 1;
            let consumed = 0;
            let bytes = 0;
            let messageCount = 0;
            let cursor: number | null = null;
            const messages: unknown[][] = [];
            for (const row of readMessageBodies(db, schema, newestFirst.slice(first, first + 20), {
                full: true,
                tools: true,
                textChars: 64 * 1024,
            })) {
                const group = [...hermesChatMessages(row)];
                const groupBytes = Buffer.byteLength(JSON.stringify(group));
                if (bytes + groupBytes > historyReplyBytes - 1024 || messageCount + group.length > 200) {
                    if (consumed === 0) {
                        throw new Error("A transcript message exceeds the response limit");
                    }
                    break;
                }
                bytes += groupBytes;
                messageCount += group.length;
                cursor = row.id;
                consumed++;
                messages.push(group);
            }
            return visibleHistoryPage(
                messages.toReversed().flat(),
                first + consumed < newestFirst.length ? cursor : null,
            );
        },
    });
}

export async function readHermesHistory(request: SqliteHistoryRead): Promise<SqliteHistoryResult> {
    const root = hermesProfileRoot(getHermesHome());
    if (request.kind === "list") {
        return catalog(root);
    }
    const path = await storePath(root, request.store ?? defaultStore);
    return path === null ? visibleHistoryPage([], null) : page(path, request);
}
