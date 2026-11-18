import type { createOrcaVault } from "virtual:clayton-orca-vault";
import { ClaytonError, type FileClient, type FileSearchEntry } from "@clayton/client";
import * as v from "valibot";
import type { OrcaSqliteDatabase } from "../../services/orca-vault-runtime.ts";
import { orcaHostPlatform } from "./history-discovery.ts";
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

type Vault = Awaited<ReturnType<typeof createOrcaVault>>;
type Provider = "zcode" | "hermes";
type HistorySource = { readonly entries: readonly FileSearchEntry[]; readonly truncated: boolean };
const catalogLimit = 200;
const pageSize = 20;
const profileLimit = 32;

async function withSnapshot<T>(
    files: FileClient,
    path: string,
    home: string,
    signal: AbortSignal,
    read: (vault: Vault, db: OrcaSqliteDatabase) => T | Promise<T>,
) {
    const [{ openSqliteSnapshot }, { createOrcaVault }] = await Promise.all([
        import("../../services/orca-sqlite-runtime.ts"),
        import("virtual:clayton-orca-vault"),
    ]);
    const bytes = await files.snapshotSqlite(path, signal);
    signal.throwIfAborted();
    const snapshot = await openSqliteSnapshot(bytes);
    try {
        const vault = await createOrcaVault({
            home,
            platform: orcaHostPlatform(home),
            read: () => {
                throw new Error("This operation only reads a SQLite snapshot.");
            },
            openDatabase: (candidate) => {
                if (candidate !== path) {
                    throw new Error("The SQLite snapshot belongs to a different database.");
                }
                return snapshot.connection;
            },
        });
        signal.throwIfAborted();
        return await read(vault, snapshot.connection);
    } catch (cause) {
        signal.throwIfAborted();
        throw new ClaytonError("sqlite_unavailable", "Saved conversations could not be read from this database.", {
            cause,
        });
    } finally {
        snapshot.close();
    }
}

function findDatabase(files: FileClient, path: string, name: string, depth: number, signal: AbortSignal) {
    return files.search({ path, prefix: name, suffix: name, depth }, signal);
}

async function findHermes(files: FileClient, home: string, signal: AbortSignal): Promise<HistorySource> {
    const roots =
        orcaHostPlatform(home) === "win32" ? [`${home}/AppData/Local/hermes`, `${home}/.hermes`] : [`${home}/.hermes`];
    const entries: FileSearchEntry[] = [];
    let truncated = false;
    for (const root of roots) {
        const [defaults, profiles] = await Promise.all([
            findDatabase(files, root, "state.db", 0, signal),
            findDatabase(files, `${root}/profiles`, "state.db", 1, signal),
        ]);
        entries.push(
            ...defaults.entries,
            ...profiles.entries.filter(({ path }) => {
                const parts = path.split(/[\\/]/u);
                return parts.at(-3)?.toLowerCase() === "profiles";
            }),
        );
        truncated ||= defaults.truncated || profiles.truncated;
    }
    return { entries: entries.slice(0, profileLimit + 1), truncated: truncated || entries.length > profileLimit + 1 };
}

function sessionMetadata(
    vault: Vault,
    db: OrcaSqliteDatabase,
    provider: Provider,
    dbPath: string,
    home: string,
    sessionId: string,
) {
    if (provider === "hermes") {
        return vault.parseHermesSqliteSession({ dbPath, sessionId, platform: orcaHostPlatform(home) });
    }
    const row = db.prepare("SELECT * FROM session WHERE id = ?").get(sessionId);
    return {
        title: typeof row?.["title"] === "string" ? row["title"] : "",
        cwd: typeof row?.["directory"] === "string" ? row["directory"] : null,
    };
}

async function listHistory(provider: Provider, files: FileClient, home: string, caller: AbortSignal) {
    const signal = AbortSignal.any([caller, AbortSignal.timeout(60_000)]);
    const source =
        provider === "hermes"
            ? await findHermes(files, home, signal)
            : await findDatabase(files, `${home}/.zcode/cli/db`, "db.sqlite", 0, signal);
    const sessions: HistorySession[] = [];
    let truncated = source.truncated;
    let readAny = false;
    let failure: unknown;
    // File transfers on a single management connection are serial.
    for (const entry of source.entries) {
        try {
            const catalog = await withSnapshot(files, entry.path, home, signal, async (vault, db) => {
                if (provider === "hermes") {
                    const profile = entry.path.split(/[\\/]/u);
                    if (
                        profile.at(-3)?.toLowerCase() === "profiles" &&
                        !vault.HERMES_PROFILE_NAME.test(profile.at(-2) ?? "")
                    ) {
                        return { sessions: [], truncated: false };
                    }
                }
                const issues: unknown[] = [];
                const query = { dbPaths: [entry.path], limit: catalogLimit + 1, issues };
                const candidates =
                    provider === "hermes"
                        ? vault.listHermesSqliteSessions(query)
                        : await vault.listOpenCodeSqliteSessions({ ...query, agent: "zcode" });
                if (query.issues.length > 0 && candidates.length === 0) {
                    throw new Error("Could not list sessions in this SQLite snapshot.");
                }
                return {
                    truncated: candidates.length > catalogLimit || query.issues.length > 0,
                    sessions: candidates.slice(0, catalogLimit).flatMap(({ file }) => {
                        const candidate = vault.splitOpenCodeSqliteCandidate(file.path, provider);
                        if (candidate === null || candidate.dbPath !== entry.path) {
                            return [];
                        }
                        const name = candidate.sessionId;
                        const metadata = sessionMetadata(vault, db, provider, entry.path, home, name);
                        return metadata === null
                            ? []
                            : [
                                  {
                                      path: `${entry.path}#${encodeURIComponent(name)}`,
                                      name,
                                      project:
                                          metadata.cwd === null || metadata.cwd.length > 4096 ? null : metadata.cwd,
                                      title: metadata.title.trim().slice(0, 160) || "Untitled session",
                                      modified: file.mtimeMs,
                                  },
                              ];
                    }),
                };
            });
            readAny = true;
            truncated ||= catalog.truncated;
            sessions.push(...catalog.sessions);
        } catch (cause) {
            signal.throwIfAborted();
            if (!(cause instanceof ClaytonError)) {
                throw cause;
            }
            failure = cause;
            truncated = true;
        }
    }
    if (!readAny && failure !== undefined) {
        throw failure;
    }
    return {
        sessions: sessions.sort((left, right) => right.modified - left.modified).slice(0, catalogLimit),
        truncated: truncated || sessions.length > catalogLimit,
    };
}

function pageHermes(vault: Vault, db: OrcaSqliteDatabase, path: string, id: string, before: number) {
    const schema = vault.readHermesSchema(db, path);
    const conversation = schema === null ? null : vault.readHermesConversation(db, schema, id);
    if (schema === null || conversation === null) {
        return { rows: [], offset: 0 };
    }
    const newestFirst = vault.displayedMessages(vault.readMessageIdentities(db, schema, conversation)).toReversed();
    const index = before === Number.MAX_SAFE_INTEGER ? -1 : newestFirst.findIndex(({ id }) => id === before);
    if (before !== Number.MAX_SAFE_INTEGER && index === -1) {
        throw new Error("The Hermes history changed while loading older messages");
    }
    const identities = newestFirst.slice(index + 1, index + 1 + pageSize);
    const messages = Array.from(
        vault.readMessageBodies(db, schema, identities, { full: true, tools: true, textChars: 64 * 1024 }),
        (body) => vault.hermesChatMessages(body),
    )
        .toReversed()
        .flat();
    const cursor = index + 1 + identities.length < newestFirst.length ? identities.at(-1)?.id : undefined;
    return historyPage(messages, cursor);
}

async function readPage(
    provider: Provider,
    files: FileClient,
    session: HistorySession,
    before: number,
    caller: AbortSignal,
) {
    const signal = AbortSignal.any([caller, AbortSignal.timeout(30_000)]);
    const path = session.path.slice(0, session.path.lastIndexOf("#"));
    return withSnapshot(files, path, files.home() ?? "", signal, (vault, db) => {
        if (provider === "hermes") {
            return pageHermes(vault, db, path, session.name, before);
        }
        const page = vault.readOpenCodeTranscriptPage({
            dbPath: path,
            sessionId: session.name,
            limit: pageSize,
            ...(before === Number.MAX_SAFE_INTEGER ? {} : { beforeMessageRowId: before }),
            agent: "zcode",
        });
        return historyPage(page?.items.map(({ message }) => message) ?? [], page?.beforeMessageRowId ?? undefined);
    });
}

function historyPage(messages: readonly unknown[], before: number | undefined) {
    const rows = messages.flatMap((value) => {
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
    return { rows, offset: before ?? 0 };
}

function snapshotHistory(provider: Provider) {
    return {
        supports: (files: FileClient) => files.canSnapshotSqlite(),
        list: listHistory.bind(null, provider),
        readPage: readPage.bind(null, provider),
    };
}

export const hermesHistory = snapshotHistory("hermes");
export const zcodeHistory = snapshotHistory("zcode");
