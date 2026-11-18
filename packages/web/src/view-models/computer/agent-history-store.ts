import type { FileClient, HistoryEntry } from "@clayton/client";
import { createStore } from "zustand/vanilla";
import { decodeCodexTranscript } from "./codex-transcript.ts";
import { decodeClaudeTranscript, type TranscriptRow } from "./transcript.ts";

const agents = [
    { id: "claude", label: "Claude Code", decode: decodeClaudeTranscript },
    { id: "codex", label: "Codex", decode: decodeCodexTranscript },
] as const;
type Agent = (typeof agents)[number];

type HistoryPhase =
    | { readonly kind: "agents" }
    | { readonly kind: "loading"; readonly agent: Agent }
    | {
          readonly kind: "sessions";
          readonly agent: Agent;
          readonly sessions: readonly HistoryEntry[];
          readonly truncated: boolean;
      }
    | {
          readonly kind: "conversation";
          readonly agent: Agent;
          readonly session: HistoryEntry;
          readonly rows: readonly TranscriptRow[];
          readonly offset: number;
          readonly loadingOlder: boolean;
          readonly problem: string | null;
      }
    | { readonly kind: "failed"; readonly agent: Agent; readonly message: string };

interface State {
    readonly agents: readonly Agent[];
    readonly phase: HistoryPhase;
    readonly back: () => void;
    readonly loadSessions: (agent: Agent) => void;
    readonly openSession: (agent: Agent, session: HistoryEntry) => void;
    readonly loadOlder: () => void;
    readonly close: () => void;
}

export type AgentHistoryStore = ReturnType<typeof createAgentHistoryStore>;

export function createAgentHistoryStore(roots: readonly string[], files: FileClient) {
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
            const signal = begin();
            set({ phase: { kind: "loading", agent } });
            void files.listHistory(agent.id, signal).then(
                ({ sessions, truncated }) => {
                    if (!signal.aborted) {
                        set({ phase: { kind: "sessions", agent, sessions, truncated } });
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
            session: HistoryEntry,
            previous?: Extract<HistoryPhase, { kind: "conversation" }>,
        ) => {
            const signal = begin();
            set({
                phase:
                    previous === undefined
                        ? { kind: "loading", agent }
                        : { ...previous, loadingOlder: true, problem: null },
            });
            void files.readHistory(agent.id, session.parts, previous?.offset, signal).then(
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
            agents: agents.filter(({ id }) => roots.includes(id)),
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
