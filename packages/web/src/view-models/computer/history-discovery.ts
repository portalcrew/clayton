import type { FileClient, FileSearchEntry } from "@clayton/client";
import type { OrcaFileHost } from "../../services/orca-vault-runtime.ts";

export function orcaHostPlatform(home: string): OrcaFileHost["platform"] {
    return /^[a-z]:[\\\\/]|^\\\\\\\\/iu.test(home) ? "win32" : "linux";
}

interface FileHistoryLocation {
    readonly path: string;
    readonly depth: number;
    readonly prefix?: string;
    readonly includes?: (entry: FileSearchEntry) => boolean;
}

export type DiscoverHistoryFiles = (
    files: FileClient,
    home: string,
    signal: AbortSignal,
) => Promise<{ readonly entries: readonly FileSearchEntry[]; readonly truncated: boolean }>;

export async function searchHistoryRoot(
    files: FileClient,
    query: Parameters<FileClient["search"]>[0],
    signal: AbortSignal,
) {
    const result = await files.search(query, signal);
    const folder = query.path.replaceAll("\\\\", "/").replace(/\/+$/u, "");
    const prefix = folder.concat("/");
    // Search returns real paths, which can differ from the requested home or directory alias.
    const root = result.entries.some(({ path }) => !path.replaceAll("\\\\", "/").startsWith(prefix))
        ? (await files.list(query.path, signal)).path
        : query.path;
    return { ...result, root };
}

function combineHistoryFiles(results: readonly Awaited<ReturnType<DiscoverHistoryFiles>>[]) {
    const entries = new Map(results.flatMap((result) => result.entries.map((entry) => [entry.path, entry])));
    return {
        entries: [...entries.values()].sort((a, b) => b.modified - a.modified),
        truncated: results.some((result) => result.truncated),
    };
}

export function localHistoryFiles(...locations: readonly FileHistoryLocation[]): DiscoverHistoryFiles {
    return async (files, home, signal) => {
        const results = await Promise.all(
            locations.map(async ({ path, depth, prefix, includes }) => {
                const result = await files.search(
                    { path: [home, path].join("/"), depth, prefix, suffix: ".jsonl" },
                    signal,
                );
                return includes === undefined ? result : { ...result, entries: result.entries.filter(includes) };
            }),
        );
        return combineHistoryFiles(results);
    };
}

interface OrcaSearchOptions {
    readonly depth: number;
    readonly prefix?: string;
    readonly suffix?: string;
    readonly includes?: (entry: FileSearchEntry) => boolean;
    readonly claudeProjectsDir?: string;
}

export function orcaHistoryFiles(agent: string, options: OrcaSearchOptions): DiscoverHistoryFiles {
    return async (files, home, signal) => {
        const { createOrcaVault } = await import("virtual:clayton-orca-vault");
        signal.throwIfAborted();
        const { AI_VAULT_AGENT_SOURCES, isDiscoverableSessionFile } = await createOrcaVault({
            home,
            platform: orcaHostPlatform(home),
            read: () => {
                throw new Error("Session discovery cannot read transcript contents.");
            },
        });
        signal.throwIfAborted();
        const source = AI_VAULT_AGENT_SOURCES[agent];
        if (source === undefined) {
            throw new Error("Orca does not provide this session source.");
        }
        const roots = source.rootDirs(
            {
                // Clayton has one authorized host, without Orca's desktop profile router.
                claudeProfileProjectsDirs: [],
                claudeProjectsDir:
                    options.claudeProjectsDir === undefined ? undefined : `${home}/${options.claudeProjectsDir}`,
            },
            [],
        );
        const extensions = source.extensions.filter(
            (extension) => options.suffix === undefined || extension === options.suffix,
        );
        const results = await Promise.all(
            roots.flatMap((path) =>
                extensions.map(async (suffix) => {
                    const result = await searchHistoryRoot(
                        files,
                        { path, depth: options.depth, prefix: options.prefix, suffix },
                        signal,
                    );
                    return {
                        ...result,
                        entries: result.entries.filter(
                            (entry) =>
                                isDiscoverableSessionFile(source, result.root, entry.path) &&
                                (options.includes?.(entry) ?? true),
                        ),
                    };
                }),
            ),
        );
        return combineHistoryFiles(results);
    };
}
