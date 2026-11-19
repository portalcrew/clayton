import type { FileClient, FileSearchEntry } from "@clayton/client";
import { createStore } from "zustand/vanilla";
import { type HistoryAgent, type HistoryAgentId, historyAgentOptions, historyAgents } from "./history-agents.ts";
import type { HistorySession } from "./history-session.ts";

export type AgentCatalog =
    | { readonly kind: "files"; readonly entries: readonly FileSearchEntry[]; readonly truncated: boolean }
    | { readonly kind: "paged"; readonly sessions: readonly HistorySession[]; readonly truncated: boolean };

export async function readAgentCatalog(
    files: FileClient,
    home: string,
    agent: HistoryAgent,
    signal: AbortSignal,
): Promise<AgentCatalog | null> {
    if ("paged" in agent) {
        return agent.paged.supports(files) ? { kind: "paged", ...(await agent.paged.list(files, home, signal)) } : null;
    }
    return { kind: "files", ...(await agent.discover(files, home, signal)) };
}

interface FoundAgent {
    readonly id: HistoryAgentId;
    readonly label: string;
    readonly catalog: AgentCatalog;
}

interface ScanResults {
    readonly found: readonly FoundAgent[];
    readonly incomplete: boolean;
}

type Phase = (ScanResults & { readonly kind: "idle" | "scanning" | "ready" }) | { readonly kind: "unsupported" };

interface State {
    readonly phase: Phase;
    readonly open: () => void;
    readonly refresh: () => void;
    readonly pause: () => void;
    readonly reset: () => void;
}

export type AgentCatalogStore = ReturnType<typeof createAgentCatalogStore>;

export function createAgentCatalogStore(getFiles: () => FileClient | null) {
    const checked = new Set<HistoryAgentId>();
    let controller: AbortController | null = null;
    return createStore<State>()((set, get) => {
        const pause = () => {
            controller?.abort();
            controller = null;
            const { phase } = get();
            if (phase.kind === "scanning") {
                set({ phase: { ...phase, kind: "idle" } });
            }
        };

        const reset = () => {
            pause();
            checked.clear();
            set({ phase: { kind: "idle", found: [], incomplete: false } });
        };

        const scan = async (files: FileClient, home: string, state: ScanResults, signal: AbortSignal) => {
            let { found, incomplete } = state;
            // A single scan can use the connection's one file transfer for SQLite snapshots.
            for (const option of historyAgentOptions) {
                if (signal.aborted) {
                    return;
                }
                if (checked.has(option.id)) {
                    continue;
                }
                const catalog = await readAgentCatalog(
                    files,
                    home,
                    historyAgents[option.id],
                    AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
                ).catch(() => {
                    incomplete = true;
                    return null;
                });
                if (signal.aborted) {
                    return;
                }
                checked.add(option.id);
                if (catalog !== null) {
                    const count = catalog.kind === "files" ? catalog.entries.length : catalog.sessions.length;
                    if (count > 0) {
                        found = [...found, { ...option, catalog }];
                    } else {
                        incomplete ||= catalog.truncated;
                    }
                }
                set({ phase: { kind: "scanning", found, incomplete } });
            }
            controller = null;
            set({ phase: { kind: "ready", found, incomplete } });
        };

        const open = () => {
            const { phase } = get();
            if (phase.kind !== "idle") {
                return;
            }
            const files = getFiles();
            const home = files?.home() ?? null;
            if (files === null || home === null) {
                set({ phase: { kind: "unsupported" } });
                return;
            }
            controller = new AbortController();
            set({ phase: { ...phase, kind: "scanning" } });
            void scan(files, home, phase, controller.signal);
        };

        return {
            phase: { kind: "idle", found: [], incomplete: false },
            open,
            refresh: () => {
                reset();
                open();
            },
            pause,
            reset,
        };
    });
}
