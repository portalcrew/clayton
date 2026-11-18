import type { FileClient, FilePage, FileSearchEntry } from "@clayton/client";
import { createStore } from "zustand/vanilla";
import { decodeCodexTranscript } from "./codex-transcript.ts";
import { decodeClaudeTranscript, type TranscriptRow } from "./transcript.ts";

const agents = [
    {
        id: "claude",
        label: "Claude Code",
        decode: decodeClaudeTranscript,
        locations: [{ path: ".claude/projects", depth: 1, prefix: "" }],
    },
    {
        id: "codex",
        label: "Codex",
        decode: decodeCodexTranscript,
        locations: [
            { path: ".codex/sessions", depth: 3, prefix: "rollout-" },
            { path: ".codex/archived_sessions", depth: 0, prefix: "rollout-" },
        ],
    },
] as const;
type Agent = (typeof agents)[number];

type HistoryPhase =
    | { readonly kind: "agents" }
    | { readonly kind: "loading"; readonly agent: Agent }
    | {
          readonly kind: "sessions";
          readonly agent: Agent;
          readonly sessions: readonly FileSearchEntry[];
          readonly truncated: boolean;
      }
    | {
          readonly kind: "conversation";
          readonly agent: Agent;
          readonly session: FileSearchEntry;
          readonly rows: readonly TranscriptRow[];
          readonly offset: number;
          readonly loadingOlder: boolean;
          readonly following: boolean;
          readonly problem: string | null;
      }
    | { readonly kind: "failed"; readonly agent: Agent; readonly message: string };

interface State {
    readonly agents: readonly Agent[];
    readonly supported: boolean;
    readonly phase: HistoryPhase;
    readonly back: () => void;
    readonly loadSessions: (agent: Agent) => void;
    readonly openSession: (agent: Agent, session: FileSearchEntry) => void;
    readonly loadOlder: () => void;
    readonly close: () => void;
}

export type AgentHistoryStore = ReturnType<typeof createAgentHistoryStore>;

export function createAgentHistoryStore(files: FileClient) {
    let pending: AbortController | null = null;
    let watching: AbortController | null = null;
    return createStore<State>()((set, get) => {
        const stopFollowing = () => {
            watching?.abort();
            watching = null;
        };
        const stopRequest = () => {
            pending?.abort();
            pending = null;
        };
        const close = () => {
            stopRequest();
            stopFollowing();
        };
        const begin = () => {
            stopRequest();
            pending = new AbortController();
            return pending.signal;
        };
        const loadSessions = (agent: Agent) => {
            stopFollowing();
            const home = files.home();
            if (home === null) {
                return;
            }
            const signal = begin();
            set({ phase: { kind: "loading", agent } });
            const requests = agent.locations.map(({ path, depth, prefix }) =>
                files.search(
                    {
                        path: [home, path].join("/"),
                        depth,
                        prefix,
                        suffix: ".jsonl",
                    },
                    signal,
                ),
            );
            void Promise.all(requests).then(
                (results) => {
                    if (!signal.aborted) {
                        const sessions = results
                            .flatMap(({ entries }) => entries)
                            .sort((a, b) => b.modified - a.modified);
                        set({
                            phase: {
                                kind: "sessions",
                                agent,
                                sessions,
                                truncated: results.some((result) => result.truncated),
                            },
                        });
                    }
                },
                () => {
                    if (!signal.aborted) {
                        set({ phase: { kind: "failed", agent, message: "Could not list saved sessions." } });
                    }
                },
            );
        };
        const openSession = async (agent: Agent, session: FileSearchEntry) => {
            close();
            const controller = new AbortController();
            watching = controller;
            const { signal } = controller;
            let cursor: { readonly offset: number; readonly identity: string; readonly modified: number } | null = null;
            let dirty = false;
            let draining = false;
            let following = false;
            const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
            const consume = (page: FilePage, completeOnly: boolean) => {
                const count = completeOnly ? page.bytes.lastIndexOf(10) + 1 : page.bytes.length;
                cursor = { offset: page.offset + count, identity: page.identity, modified: page.modified };
                return agent.decode(text(page.bytes.subarray(0, count)), page.offset);
            };
            const snapshot = async () => {
                const page = await files.readTail(session.path, undefined, true, signal);
                if (!signal.aborted) {
                    set({
                        phase: {
                            kind: "conversation",
                            agent,
                            session,
                            rows: consume(page, following),
                            offset: page.offset,
                            loadingOlder: false,
                            following,
                            problem: null,
                        },
                    });
                }
            };
            const drain = async () => {
                if (draining || cursor === null || signal.aborted) {
                    return;
                }
                draining = true;
                try {
                    while (dirty && cursor !== null && !signal.aborted) {
                        dirty = false;
                        const before = cursor;
                        const page = await files.readRange(session.path, before.offset, signal);
                        if (signal.aborted) {
                            return;
                        }
                        if (
                            page.identity === before.identity &&
                            page.size === before.offset &&
                            page.modified === before.modified
                        ) {
                            continue;
                        }
                        if (
                            page.identity !== before.identity ||
                            page.size <= before.offset ||
                            (page.bytes.lastIndexOf(10) < 0 && page.size > page.offset + page.bytes.length)
                        ) {
                            await snapshot();
                            continue;
                        }
                        const rows = consume(page, true);
                        const phase = get().phase;
                        if (phase.kind === "conversation") {
                            set({ phase: { ...phase, rows: [...phase.rows, ...rows], problem: null } });
                        }
                        dirty ||= page.size > page.offset + page.bytes.length;
                    }
                } catch {
                    const phase = get().phase;
                    if (!signal.aborted && phase.kind === "conversation") {
                        set({ phase: { ...phase, problem: "Waiting for the saved conversation file." } });
                    }
                } finally {
                    draining = false;
                }
            };
            set({ phase: { kind: "loading", agent } });
            try {
                if (files.canWatch()) {
                    await files
                        .watch(session.path, signal, (state) => {
                            if (state === "ended") {
                                following = false;
                                const phase = get().phase;
                                if (phase.kind === "conversation") {
                                    set({
                                        phase: {
                                            ...phase,
                                            following,
                                            problem: "Live updates stopped. Reopen this session to retry.",
                                        },
                                    });
                                }
                                return;
                            }
                            dirty = true;
                            void drain();
                        })
                        .then(
                            () => {
                                following = true;
                            },
                            () => undefined,
                        );
                }
                if (!signal.aborted) {
                    await snapshot();
                    void drain();
                }
            } catch {
                if (!signal.aborted) {
                    stopFollowing();
                    set({ phase: { kind: "failed", agent, message: "Could not read the saved conversation." } });
                }
            }
        };
        const loadOlder = () => {
            const phase = get().phase;
            if (phase.kind !== "conversation" || phase.loadingOlder || phase.offset === 0) {
                return;
            }
            const signal = begin();
            set({ phase: { ...phase, loadingOlder: true, problem: null } });
            void files.readTail(phase.session.path, phase.offset, true, signal).then(
                ({ offset, bytes }) => {
                    const current = get().phase;
                    if (!signal.aborted && current.kind === "conversation" && current.offset === phase.offset) {
                        const rows = phase.agent.decode(new TextDecoder().decode(bytes), offset);
                        set({ phase: { ...current, rows: [...rows, ...current.rows], offset, loadingOlder: false } });
                    }
                },
                () => {
                    const current = get().phase;
                    if (!signal.aborted && current.kind === "conversation") {
                        set({ phase: { ...current, loadingOlder: false, problem: "Could not read older messages." } });
                    }
                },
            );
        };
        return {
            agents,
            supported: files.home() !== null,
            phase: { kind: "agents" },
            back: () => {
                const phase = get().phase;
                if (phase.kind === "conversation") {
                    loadSessions(phase.agent);
                } else {
                    close();
                    set({ phase: { kind: "agents" } });
                }
            },
            loadSessions,
            openSession: (agent, session) => {
                void openSession(agent, session);
            },
            loadOlder,
            close,
        };
    });
}
