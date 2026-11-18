import type { createOrcaVault, OrcaVaultSession } from "virtual:clayton-orca-vault";
import { ClaytonError, type FileClient, type FileSearchEntry } from "@clayton/client";
import { orcaHostPlatform, searchHistoryRoot } from "./history-discovery.ts";
import {
    documentHistoryPage,
    parseDiscoveredDocument,
    readHistoryFile,
    scanDiscoveredDocuments,
} from "./history-orca-files.ts";
import type { HistorySession } from "./history-session.ts";

type Vault = Awaited<ReturnType<typeof createOrcaVault>>;
const catalogLimit = 40;

function portable(path: string): string {
    return path.replaceAll("\\", "/");
}

async function openMetadataVault(home: string) {
    const { createOrcaVault } = await import("virtual:clayton-orca-vault");
    return createOrcaVault({
        home,
        platform: orcaHostPlatform(home),
        read: () => {
            throw new Error("Antigravity metadata helpers use their own file reader.");
        },
    });
}

function brainRoots(vault: Vault, home: string) {
    return [...vault.ANTIGRAVITY_HISTORY_ROOTS, vault.ANTIGRAVITY_ACP_HOME].map((origin) =>
        [portable(home).replace(/\/$/u, ""), ".gemini", origin, "brain"].join("/"),
    );
}

function sessionRoot(roots: readonly string[], path: string): string | undefined {
    const normalized = portable(path);
    return roots.find(
        (root) => normalized.startsWith(root.concat("/")) && normalized.slice(root.length + 1).split("/").length === 4,
    );
}

async function discover(vault: Vault, roots: readonly string[], files: FileClient, signal: AbortSignal) {
    const entries: FileSearchEntry[] = [];
    const resolvedRoots: string[] = [];
    let truncated = false;
    for (const path of roots) {
        const result = await searchHistoryRoot(
            files,
            { path, depth: 3, prefix: "transcript", suffix: ".jsonl" },
            signal,
        );
        const root = portable(result.root);
        resolvedRoots.push(root);
        truncated ||= result.truncated;
        entries.push(
            ...result.entries.filter(
                ({ path: candidate }) =>
                    sessionRoot([root], candidate) !== undefined && vault.isAntigravityTranscriptPath(candidate),
            ),
        );
    }
    return { entries: entries.sort((a, b) => b.modified - a.modified), truncated, resolvedRoots };
}

async function readIndex(files: FileClient, path: string, limit: number, signal: AbortSignal) {
    const requested = portable(path);
    const separator = requested.lastIndexOf("/");
    const directory = requested.slice(0, separator);
    const name = requested.slice(separator + 1);
    try {
        const { entries } = await files.search({ path: directory, prefix: name, suffix: name, depth: 0 }, signal);
        if (!entries.some(({ path }) => portable(path) === requested)) {
            return null;
        }
        const first = await files.readRange(path, 0, signal);
        if (first.size > limit) {
            return null;
        }
        const decoder = new TextDecoder();
        const chunks: string[] = [];
        for await (const page of readHistoryFile(files, path, signal, first)) {
            chunks.push(decoder.decode(page, { stream: true }));
        }
        return chunks.join("") + decoder.decode();
    } catch (error) {
        if (error instanceof ClaytonError && (error.code === "file_changed" || error.code === "file_not_found")) {
            return null;
        }
        throw error;
    }
}

function workspaceResolver(vault: Vault, files: FileClient, roots: readonly string[], signal: AbortSignal) {
    const workspace = vault.createAntigravityWorkspaceResolver((path) =>
        readIndex(files, path, vault.ANTIGRAVITY_INDEX_MAX_BYTES, signal),
    );
    return (metadata: OrcaVaultSession) => {
        const root = sessionRoot(roots, metadata.filePath);
        return root === undefined
            ? metadata
            : workspace.enrich(metadata, vault.antigravityHistoryPathForBrainDir(root));
    };
}

export const antigravityHistory = {
    supports: () => true,
    async list(files: FileClient, home: string, caller: AbortSignal) {
        const signal = AbortSignal.any([caller, AbortSignal.timeout(60_000)]);
        const vault = await openMetadataVault(home);
        const roots = brainRoots(vault, home);
        const { entries, truncated, resolvedRoots } = await discover(vault, roots, files, signal);
        const examined = entries.slice(0, catalogLimit);
        const parsed = await scanDiscoveredDocuments("antigravity", files, home, examined, signal);
        const withWorkspace = workspaceResolver(vault, files, resolvedRoots, signal);
        const byPath = new Map(examined.map((entry) => [entry.path, entry]));
        const sessions: HistorySession[] = [];
        for (const metadata of vault.dedupeScannedSessions(parsed)) {
            const entry = byPath.get(metadata.filePath);
            if (entry !== undefined) {
                const { title, cwd } = await withWorkspace(metadata);
                sessions.push({ ...entry, title, project: cwd, modified: vault.sessionSortTime(metadata) });
            }
        }
        return {
            sessions: sessions.sort((a, b) => b.modified - a.modified),
            truncated: truncated || examined.length < entries.length,
        };
    },
    async readPage(files: FileClient, session: HistorySession, before: number, caller: AbortSignal) {
        const signal = AbortSignal.any([caller, AbortSignal.timeout(30_000)]);
        const { rows } = await parseDiscoveredDocument("antigravity", files, files.home() ?? "", session, signal);
        return documentHistoryPage(rows, before);
    },
};
