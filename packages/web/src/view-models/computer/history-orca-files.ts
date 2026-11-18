import type { OrcaFileAgent, OrcaMessageSink } from "virtual:clayton-orca-vault";
import { ClaytonError, type FileClient, type FilePage, type FileSearchEntry, MAX_FILE_BYTES } from "@clayton/client";
import type { OrcaFileHost } from "../../services/orca-vault-runtime.ts";
import { orcaHistoryFiles, orcaHostPlatform } from "./history-discovery.ts";
import type { HistorySession } from "./history-session.ts";
import { type TranscriptRow, textValue } from "./transcript.ts";

type DocumentAgent = Exclude<OrcaFileAgent, "copilot">;

export async function* readHistoryFile(files: FileClient, path: string, signal: AbortSignal, head?: FilePage) {
    signal.throwIfAborted();
    const first = head ?? (await files.readRange(path, 0, signal));
    if (first.size > MAX_FILE_BYTES) {
        throw new ClaytonError("file_too_large", "This conversation exceeds the supported file size.");
    }
    let page = first;
    for (;;) {
        if (page.size !== first.size || page.identity !== first.identity || page.modified !== first.modified) {
            throw new ClaytonError("file_changed", "This conversation changed while it was being read.");
        }
        yield page.bytes;
        const next = page.offset + page.bytes.byteLength;
        if (next >= first.size) {
            return;
        }
        if (page.bytes.byteLength === 0) {
            throw new ClaytonError("file_changed", "This conversation changed while it was being read.");
        }
        page = await files.readRange(path, next, signal);
    }
}

async function parseVaultFile(
    agent: OrcaFileAgent,
    session: Pick<HistorySession, "path" | "modified">,
    home: string,
    input: Pick<OrcaFileHost, "read" | "stat">,
    offset: number,
    signal: AbortSignal,
    capture = true,
) {
    const { createOrcaVault } = await import("virtual:clayton-orca-vault");
    signal.throwIfAborted();
    const platform = orcaHostPlatform(home);
    let companion: string | null = null;
    let indexPath: string | null = null;
    const vault = await createOrcaVault({
        home,
        platform,
        stat: (path, streamSignal) => {
            if (path !== indexPath || input.stat === undefined) {
                throw new ClaytonError("invalid_file_request", "The parser requested a different file.");
            }
            return input.stat(path, AbortSignal.any([signal, streamSignal]));
        },
        read: async function* (path, streamSignal) {
            if (
                path !== session.path &&
                path !== companion &&
                path !== indexPath &&
                !(agent === "kimi" && isKimiWire(path, session.path))
            ) {
                throw new ClaytonError("invalid_file_request", "The parser requested a different file.");
            }
            try {
                yield* input.read(path, AbortSignal.any([signal, streamSignal]));
            } catch (error) {
                if (path === companion && error instanceof ClaytonError && error.code === "file_not_found") {
                    // Orca treats a missing transcript beside valid metadata as an empty session.
                    throw Object.assign(new Error(error.message, { cause: error }), { code: "ENOENT" });
                }
                throw error;
            }
        },
    });
    if (agent === "kimi") {
        indexPath = vault.kimiSessionIndexPathFromStatePath(session.path);
    }
    if (agent === "cline" || agent === "kiro" || agent === "rovo") {
        companion = vault.aiVaultSessionLogFilePath({ agent, filePath: session.path });
    }
    const rows: TranscriptRow[] = [];
    const file = {
        path: session.path,
        mtimeMs: session.modified,
        modifiedAt: new Date(session.modified).toISOString(),
    };
    const sink: OrcaMessageSink = {
        active: capture,
        push: ({ role, text }) => {
            if (!capture) {
                return;
            }
            rows.push({
                id: [offset, rows.length].join(":"),
                role: role === "tool" ? "system" : role,
                blocks:
                    role === "tool"
                        ? [{ kind: "result", callId: null, failed: false, text }]
                        : [{ kind: "text", text }],
            });
        },
        reset: () => {
            rows.length = 0;
        },
    };
    try {
        if (agent === "antigravity") {
            const state = vault.createAntigravitySessionResumeState(file, sink);
            for await (const line of vault.streamSessionLines(session.path, signal)) {
                state.consumeLine(line);
            }
            signal.throwIfAborted();
            return { rows, metadata: state.finalize(platform) };
        }
        const metadata = await vault.parseAgentSessionFile({ agent, file, codexHome: null }, platform, sink, signal);
        signal.throwIfAborted();
        return { rows, metadata };
    } finally {
        if (agent === "kimi") {
            vault.clearKimiSessionIndexCache();
        }
    }
}

function directoryOf(path: string): string {
    return path.slice(0, Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")));
}

function normalizeSeparators(path: string): string {
    return path.replaceAll("\\", "/");
}

function isKimiWire(path: string, state: string): boolean {
    const prefix = [normalizeSeparators(directoryOf(state)), "agents", ""].join("/");
    const normalized = normalizeSeparators(path);
    if (!normalized.startsWith(prefix)) {
        return false;
    }
    const parts = normalized.slice(prefix.length).split("/");
    const agent = parts[0];
    return (
        parts.length === 2 &&
        parts[1] === "wire.jsonl" &&
        agent !== undefined &&
        agent !== "" &&
        agent !== "." &&
        agent !== ".." &&
        !/[:\0]/u.test(agent)
    );
}

function createDocumentReader(files: FileClient, session: Pick<HistorySession, "path">, agent: DocumentAgent) {
    const verified = new Set([session.path]);
    let indexHead: { readonly path: string; readonly page: FilePage } | undefined;

    const verifyKimiFile = async (path: string, signal: AbortSignal) => {
        if (agent !== "kimi" || verified.has(path)) {
            return;
        }
        const directory = directoryOf(path);
        const name = path.slice(directory.length + 1);
        const found = await files.search({ path: directory, prefix: name, suffix: name, depth: 0 }, signal);
        // The host search returns regular files with canonical paths, excluding symlink entries.
        if (!found.entries.some((entry) => normalizeSeparators(entry.path) === normalizeSeparators(path))) {
            throw new ClaytonError("file_not_found", "The Kimi companion file is unavailable.");
        }
        verified.add(path);
    };

    return {
        async *read(path: string, signal: AbortSignal) {
            await verifyKimiFile(path, signal);
            const head = indexHead?.path === path ? indexHead.page : undefined;
            if (head !== undefined) {
                indexHead = undefined;
            }
            yield* readHistoryFile(files, path, signal, head);
        },
        async stat(path: string, signal: AbortSignal) {
            await verifyKimiFile(path, signal);
            const page = await files.readRange(path, 0, signal);
            indexHead = { path, page };
            // The Orca index cache is confined to this read; both operations share the same first page.
            return { size: page.size, mtimeMs: page.modified, ctimeMs: page.modified };
        },
    } satisfies Pick<OrcaFileHost, "read" | "stat">;
}

export function parseDiscoveredDocument(
    agent: DocumentAgent,
    files: FileClient,
    home: string,
    session: Pick<HistorySession, "path" | "modified">,
    signal: AbortSignal,
    capture = true,
) {
    return parseVaultFile(agent, session, home, createDocumentReader(files, session, agent), 0, signal, capture);
}

// Leave file-request capacity for the other workspace pane.
export async function scanDiscoveredDocuments(
    agent: DocumentAgent,
    files: FileClient,
    home: string,
    entries: readonly FileSearchEntry[],
    signal: AbortSignal,
) {
    const results = [];
    for (let index = 0; index < entries.length; index += 2) {
        signal.throwIfAborted();
        const batch = await Promise.all(
            entries.slice(index, index + 2).map(async (entry) => {
                try {
                    const { metadata } = await parseDiscoveredDocument(agent, files, home, entry, signal, false);
                    return metadata === null ? [] : [metadata];
                } catch (error) {
                    if (
                        error instanceof ClaytonError &&
                        ["file_not_found", "file_changed", "file_too_large"].includes(error.code)
                    ) {
                        return [];
                    }
                    throw error;
                }
            }),
        );
        results.push(...batch.flat());
    }
    return results;
}

export function documentHistoryPage(rows: readonly TranscriptRow[], before: number) {
    const end = Math.min(before, rows.length);
    const offset = Math.max(0, end - 100);
    return { rows: rows.slice(offset, end), offset };
}

async function readOrcaHistory(
    agent: DocumentAgent,
    files: FileClient,
    session: HistorySession,
    before: number,
    outerSignal: AbortSignal,
) {
    const signal = AbortSignal.any([outerSignal, AbortSignal.timeout(30_000)]);
    const { rows, metadata } = await parseDiscoveredDocument(agent, files, files.home() ?? "", session, signal);
    return {
        ...documentHistoryPage(rows, before),
        session:
            metadata === null
                ? session
                : { ...session, title: metadata.title || session.title, project: metadata.cwd ?? session.project },
    };
}

export function vaultDocumentHistory(agent: DocumentAgent, options: Parameters<typeof orcaHistoryFiles>[1]) {
    const discover = orcaHistoryFiles(agent, options);
    return {
        supports: () => true,
        async list(files: FileClient, home: string, signal: AbortSignal) {
            const { entries, truncated } = await discover(files, home, signal);
            if (agent === "kiro" || agent === "kimi") {
                return { sessions: await listManifestMetadata(agent, files, home, entries, signal), truncated };
            }
            return {
                sessions: entries.map((entry) => ({
                    ...entry,
                    title: entry.name,
                    project: agent === "gemini" ? (entry.path.split(/[\\\\/]/u).at(-3) ?? null) : null,
                })),
                truncated,
            };
        },
        readPage: readOrcaHistory.bind(null, agent),
    };
}

async function listManifestMetadata(
    agent: "kiro" | "kimi",
    files: FileClient,
    home: string,
    entries: readonly FileSearchEntry[],
    signal: AbortSignal,
) {
    if (entries.length === 0) {
        return [];
    }
    const { createOrcaVault } = await import("virtual:clayton-orca-vault");
    const { listedKiroMetadata, parseJsonObject } = await createOrcaVault({
        home,
        platform: orcaHostPlatform(home),
        read: () => {
            throw new Error("The catalogue reads metadata only.");
        },
    });
    const decode = agent === "kiro" ? listedKiroMetadata : parseJsonObject;
    const sessions: HistorySession[] = [];
    for (let index = 0; index < entries.length; index += 4) {
        signal.throwIfAborted();
        const batch = await Promise.all(
            entries.slice(index, index + 4).map(async (entry) => {
                const page = await files.readRange(entry.path, 0, signal).catch((error: unknown) => {
                    if (error instanceof ClaytonError && error.code === "file_not_found") {
                        return null;
                    }
                    throw error;
                });
                // Only complete manifests can establish session metadata.
                if (page === null || page.size !== page.bytes.byteLength) {
                    return [];
                }
                const metadata = decode(new TextDecoder().decode(page.bytes));
                return metadata === null
                    ? []
                    : [
                          {
                              ...entry,
                              title: textValue(metadata["title"]) ?? entry.name,
                              project: textValue(metadata["cwd"]),
                          },
                      ];
            }),
        );
        sessions.push(...batch.flat());
    }
    return sessions;
}

async function readCopilotPage(text: string, offset: number, signal: AbortSignal, session?: HistorySession) {
    const file = session ?? { path: "events.jsonl", modified: 0 };
    return parseVaultFile(
        "copilot",
        file,
        "",
        {
            async *read(_path, readSignal) {
                readSignal.throwIfAborted();
                yield new TextEncoder().encode(text);
            },
        },
        offset,
        signal,
    );
}

export async function decodeCopilotHistory(text: string, offset: number, signal: AbortSignal) {
    if (text.length === 0) {
        return [];
    }
    const { rows } = await readCopilotPage(text, offset, signal);
    return rows;
}

export async function enrichCopilotHistory(session: HistorySession, text: string, signal: AbortSignal) {
    const { metadata } = await readCopilotPage(text, 0, signal, session);
    return metadata === null
        ? session
        : {
              ...session,
              title: metadata.title || session.title,
              project: metadata.cwd ?? session.project,
          };
}
