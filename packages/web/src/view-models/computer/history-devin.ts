import type { createOrcaVault, OrcaVaultSession } from "virtual:clayton-orca-vault";
import { ClaytonError, type FileClient, type SqliteSelect } from "@clayton/client";
import { orcaHistoryFiles, orcaHostPlatform } from "./history-discovery.ts";
import { documentHistoryPage, parseDiscoveredDocument, scanDiscoveredDocuments } from "./history-orca-files.ts";
import type { HistorySession } from "./history-session.ts";
import { textValue } from "./transcript.ts";

const discover = orcaHistoryFiles("devin", { depth: 0 });
const catalogLimit = 40;
const columns = ["title", "working_directory", "created_at", "last_activity_at", "hidden"] as const;
type IndexColumn = (typeof columns)[number];
type IndexValue = string | number | null;
type IndexRow = ReadonlyMap<IndexColumn, IndexValue>;
type Vault = Awaited<ReturnType<typeof createOrcaVault>>;

function normalizedPath(path: string): string {
    return path.replaceAll("\\", "/");
}

async function selectIndex(files: FileClient, path: string, filters: SqliteSelect["filters"], signal: AbortSignal) {
    const select = (fields: readonly IndexColumn[]) =>
        files
            .selectSqlite(
                path,
                {
                    table: "sessions",
                    columns: ["id", ...fields],
                    omitLargeText: [...fields],
                    filters,
                    limit: catalogLimit,
                    offset: 0,
                },
                signal,
            )
            .catch((error: unknown) => {
                if (error instanceof ClaytonError && error.code === "sqlite_unavailable") {
                    return null;
                }
                throw error;
            });
    const index = new Map<string, Map<IndexColumn, IndexValue>>();
    async function apply(fields: readonly IndexColumn[]) {
        const result = await select(fields);
        if (result === null) {
            return false;
        }
        for (const [id, ...values] of result.rows) {
            if (typeof id !== "string") {
                continue;
            }
            const row = index.get(id) ?? new Map<IndexColumn, IndexValue>();
            for (const [position, field] of fields.entries()) {
                row.set(field, values[position] ?? null);
            }
            index.set(id, row);
        }
        return true;
    }
    if (!(await apply(columns)) && (await apply([]))) {
        // Older Devin stores omit optional columns. A successful id-only read distinguishes them.
        for (const column of columns) {
            await apply([column]);
        }
    }
    return index;
}

async function readIndex(files: FileClient, path: string, ids: readonly string[], signal: AbortSignal) {
    if (!files.canReadSqlite() || ids.length === 0) {
        return new Map<string, IndexRow>();
    }
    const target = normalizedPath(path);
    const parent = target.slice(0, target.lastIndexOf("/"));
    const found = await files.search({ path: parent, prefix: "sessions.db", suffix: ".db", depth: 0 }, signal);
    if (!found.entries.some((entry) => normalizedPath(entry.path) === target)) {
        return new Map<string, IndexRow>();
    }
    const boundedIds = [...new Set(ids)].filter((id) => id.length <= 512);
    return boundedIds.length === 0
        ? new Map<string, IndexRow>()
        : selectIndex(files, path, [{ column: "id", values: boundedIds }], signal);
}

function isoTime(value: IndexValue | undefined): string | null {
    const seconds = Number(value);
    const time = new Date(seconds * 1000);
    return seconds > 0 && Number.isFinite(time.getTime()) ? time.toISOString() : null;
}

function enrich(
    vault: Vault,
    platform: ReturnType<typeof orcaHostPlatform>,
    session: OrcaVaultSession,
    index: IndexRow | undefined,
) {
    if (index === undefined) {
        return session;
    }
    const hidden = Number(index.get("hidden") ?? 0);
    return Number.isFinite(hidden) && hidden !== 0
        ? null
        : vault.mergeCursorChatMeta(
              session,
              {
                  title: textValue(index.get("title"))?.trim() ?? null,
                  cwd: textValue(index.get("working_directory"))?.trim() ?? null,
                  createdAt: isoTime(index.get("created_at")),
                  updatedAt: isoTime(index.get("last_activity_at")),
              },
              platform,
          );
}

async function vaultForDiscovery(home: string, platform: ReturnType<typeof orcaHostPlatform>) {
    const { createOrcaVault } = await import("virtual:clayton-orca-vault");
    return createOrcaVault({
        home,
        platform,
        read: () => {
            throw new Error("Devin metadata helpers do not read transcripts.");
        },
    });
}

export const devinHistory = {
    supports: () => true,
    async list(files: FileClient, home: string, caller: AbortSignal) {
        const signal = AbortSignal.any([caller, AbortSignal.timeout(60_000)]);
        const { entries, truncated } = await discover(files, home, signal);
        if (entries.length === 0) {
            return { sessions: [], truncated };
        }
        const platform = orcaHostPlatform(home);
        const vault = await vaultForDiscovery(home, platform);
        const byDatabase = new Map<string, OrcaVaultSession[]>();
        const examined = entries.slice(0, catalogLimit);
        const entryByPath = new Map(examined.map((entry) => [entry.path, entry]));
        for (const metadata of await scanDiscoveredDocuments("devin", files, home, examined, signal)) {
            const database = vault.devinSessionsDbPath(metadata.filePath);
            const siblings = byDatabase.get(database) ?? [];
            siblings.push(metadata);
            byDatabase.set(database, siblings);
        }
        const groups = await Promise.all(
            Array.from(byDatabase, async ([database, transcripts]) => {
                const index = await readIndex(
                    files,
                    database,
                    transcripts.map(({ sessionId }) => sessionId),
                    signal,
                );
                return transcripts.flatMap((metadata) => {
                    const visible = enrich(vault, platform, metadata, index.get(metadata.sessionId));
                    return visible === null ? [] : [visible];
                });
            }),
        );
        const sessions = vault.dedupeScannedSessions(groups.flat()).flatMap((metadata) => {
            const entry = entryByPath.get(metadata.filePath);
            return entry === undefined
                ? []
                : [
                      {
                          ...entry,
                          title: metadata.title,
                          project: metadata.cwd,
                          modified: vault.sessionSortTime(metadata),
                      },
                  ];
        });
        return {
            sessions: sessions.sort((a, b) => b.modified - a.modified),
            truncated: truncated || entries.length > examined.length,
        };
    },
    async readPage(files: FileClient, session: HistorySession, before: number, caller: AbortSignal) {
        const signal = AbortSignal.any([caller, AbortSignal.timeout(30_000)]);
        const home = files.home() ?? "";
        const platform = orcaHostPlatform(home);
        const { rows, metadata } = await parseDiscoveredDocument("devin", files, home, session, signal);
        if (metadata === null) {
            return documentHistoryPage([], before);
        }
        const vault = await vaultForDiscovery(home, platform);
        const index = await readIndex(
            files,
            vault.devinSessionsDbPath(metadata.filePath),
            [metadata.sessionId],
            signal,
        );
        const visible = enrich(vault, platform, metadata, index.get(metadata.sessionId));
        return visible === null
            ? documentHistoryPage([], before)
            : {
                  ...documentHistoryPage(rows, before),
                  session: { ...session, title: visible.title, project: visible.cwd },
              };
    },
};
