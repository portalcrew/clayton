import type { FileClient, FileSearchEntry } from "@clayton/client";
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
    return createStore<State>()((set, get) => {
        const close = () => {
            pending?.abort();
            pending = null;
        };
        const begin = () => {
            close();
            pending = new AbortController();
            return pending.signal;
        };
        const loadSessions = (agent: Agent) => {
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
        const read = (
            agent: Agent,
            session: FileSearchEntry,
            previous?: Extract<HistoryPhase, { kind: "conversation" }>,
        ) => {
            const signal = begin();
            set({
                phase:
                    previous === undefined
                        ? { kind: "loading", agent }
                        : { ...previous, loadingOlder: true, problem: null },
            });
            void files.readTail(session.path, previous?.offset, true, signal).then(
                ({ offset, bytes }) => {
                    if (!signal.aborted) {
                        const rows = agent.decode(new TextDecoder().decode(bytes), offset);
                        set({
                            phase: {
                                kind: "conversation",
                                agent,
                                session,
                                rows: [...rows, ...(previous?.rows ?? [])],
                                offset,
                                loadingOlder: false,
                                problem: null,
                            },
                        });
                    }
                },
                () => {
                    if (!signal.aborted) {
                        const message = "Could not read the saved conversation.";
                        set({
                            phase:
                                previous === undefined
                                    ? { kind: "failed", agent, message }
                                    : { ...previous, loadingOlder: false, problem: message },
                        });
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
            openSession: read,
            loadOlder: () => {
                const phase = get().phase;
                if (phase.kind === "conversation" && !phase.loadingOlder && phase.offset > 0) {
                    read(phase.agent, phase.session, phase);
                }
            },
            close,
        };
    });
}
