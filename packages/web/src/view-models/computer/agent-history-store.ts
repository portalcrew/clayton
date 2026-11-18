import type { FileClient, FilePage, FileSearchEntry } from "@clayton/client";
import { createStore } from "zustand/vanilla";
import { decodeCodeBuddyTranscript } from "./codebuddy-transcript.ts";
import { decodeCodexTranscript } from "./codex-transcript.ts";
import { readHistoryImage } from "./history-image.ts";
import { previousHistoryOffset, readHistoryWindow } from "./history-pagination.ts";
import { groupSessions, type HistorySession, sessionDetails } from "./history-session.ts";
import { decodeClaudeTranscript, lastDialogueId, type TranscriptRow } from "./transcript.ts";

const agents = {
    claude: {
        label: "Claude Code",
        decode: decodeClaudeTranscript,
        locations: [{ path: ".claude/projects", depth: 1, prefix: "" }],
    },
    codex: {
        label: "Codex",
        decode: decodeCodexTranscript,
        locations: [
            { path: ".codex/sessions", depth: 3, prefix: "rollout-" },
            { path: ".codex/archived_sessions", depth: 0, prefix: "rollout-" },
        ],
    },
    codebuddy: {
        label: "CodeBuddy",
        decode: decodeCodeBuddyTranscript,
        locations: [{ path: ".codebuddy/projects", depth: 1, prefix: "" }],
    },
} as const;
export type HistoryAgentId = keyof typeof agents;

export const historyAgentOptions = (["codex", "claude", "codebuddy"] as const).map((id) => ({
    id,
    label: agents[id].label,
}));

const sessionBatch = 24;
type OlderMessages =
    | { readonly kind: "idle" }
    | { readonly kind: "loading"; readonly scanned: number }
    | { readonly kind: "found"; readonly entryId: string };

interface SessionList {
    readonly kind: "sessions";
    readonly entries: readonly FileSearchEntry[];
    readonly sessions: readonly HistorySession[];
    readonly groups: ReturnType<typeof groupSessions>;
    readonly truncated: boolean;
    readonly loadingMore: boolean;
}

type HistoryPhase =
    | { readonly kind: "unsupported" }
    | { readonly kind: "loading" }
    | SessionList
    | {
          readonly kind: "conversation";
          readonly session: HistorySession;
          readonly rows: readonly TranscriptRow[];
          readonly offset: number;
          readonly older: OlderMessages;
          readonly following: boolean;
          readonly problem: string | null;
      }
    | { readonly kind: "failed"; readonly message: string };

interface State {
    readonly readImage: (path: string, signal: AbortSignal) => Promise<Blob>;
    readonly copyText: (text: string) => Promise<void>;
    readonly agentLabel: string;
    readonly phase: HistoryPhase;
    readonly back: () => void;
    readonly open: () => void;
    readonly openSession: (session: HistorySession) => void;
    readonly loadMoreSessions: () => void;
    readonly loadOlder: () => void;
    readonly stopOlder: () => void;
    readonly close: () => void;
}

export type AgentHistoryStore = ReturnType<typeof createAgentHistoryStore>;

export function createAgentHistoryStore(files: FileClient, agentId: HistoryAgentId, copyText: State["copyText"]) {
    const agent = agents[agentId];
    let pending: AbortController | null = null;
    let watching: AbortController | null = null;
    let listing: SessionList | null = null;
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
        const readSessionBatch = async (list: SessionList, signal: AbortSignal) => {
            const entries = list.entries.slice(list.sessions.length, list.sessions.length + sessionBatch);
            const sessions = [...list.sessions];
            for (let index = 0; index < entries.length && !signal.aborted; index += 3) {
                const batch = entries.slice(index, index + 3);
                sessions.push(
                    ...(await Promise.all(
                        batch.map(async (entry) => {
                            const head = await files.readRange(entry.path, 0, signal).then(
                                ({ bytes }) => new TextDecoder().decode(bytes),
                                () => "",
                            );
                            return sessionDetails(agentId, entry, head);
                        }),
                    )),
                );
            }
            if (!signal.aborted) {
                listing = { ...list, sessions, groups: groupSessions(sessions), loadingMore: false };
                set({ phase: listing });
            }
        };
        const open = () => {
            stopFollowing();
            const home = files.home();
            if (home === null) {
                set({ phase: { kind: "unsupported" } });
                return;
            }
            listing = null;
            const signal = begin();
            set({ phase: { kind: "loading" } });
            const requests = agent.locations.map(({ path, depth, prefix }) =>
                files.search({ path: [home, path].join("/"), depth, prefix, suffix: ".jsonl" }, signal),
            );
            void Promise.all(requests).then(
                (results) => {
                    if (!signal.aborted) {
                        const entries = results
                            .flatMap(({ entries }) => entries)
                            .sort((a, b) => b.modified - a.modified);
                        void readSessionBatch(
                            {
                                kind: "sessions",
                                entries,
                                sessions: [],
                                groups: [],
                                truncated: results.some((result) => result.truncated),
                                loadingMore: false,
                            },
                            signal,
                        );
                    }
                },
                () => {
                    if (!signal.aborted) {
                        set({ phase: { kind: "failed", message: "Could not list saved sessions." } });
                    }
                },
            );
        };
        const loadMoreSessions = () => {
            const phase = get().phase;
            if (phase.kind === "sessions" && !phase.loadingMore && phase.sessions.length < phase.entries.length) {
                const signal = begin();
                set({ phase: { ...phase, loadingMore: true } });
                void readSessionBatch(phase, signal);
            }
        };
        const openSession = async (session: HistorySession) => {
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
                const count = following ? page.bytes.lastIndexOf(10) + 1 : page.bytes.length;
                let rows = agent.decode(text(page.bytes.subarray(0, count)), page.offset);
                let offset = previousHistoryOffset(page);
                if (lastDialogueId(rows) === undefined && offset > 0) {
                    const earlier = await readHistoryWindow(files, agent.decode, session.path, offset, signal, true);
                    offset = earlier.offset;
                    rows = [...earlier.rows, ...rows];
                }
                if (!signal.aborted) {
                    stopRequest();
                    cursor = { offset: page.offset + count, identity: page.identity, modified: page.modified };
                    set({
                        phase: {
                            kind: "conversation",
                            session,
                            rows,
                            offset,
                            older: { kind: "idle" },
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
            set({ phase: { kind: "loading" } });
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
                    set({ phase: { kind: "failed", message: "Could not read the saved conversation." } });
                }
            }
        };
        const loadOlder = async () => {
            const phase = get().phase;
            if (phase.kind !== "conversation" || phase.older.kind === "loading" || phase.offset === 0) {
                return;
            }
            const signal = begin();
            set({ phase: { ...phase, older: { kind: "loading", scanned: 0 }, problem: null } });
            let before = phase.offset;
            try {
                while (before > 0 && !signal.aborted) {
                    const { rows, offset, messageId } = await readHistoryWindow(
                        files,
                        agent.decode,
                        phase.session.path,
                        before,
                        signal,
                    );
                    const current = get().phase;
                    if (signal.aborted || current.kind !== "conversation") {
                        return;
                    }
                    if (offset >= before) {
                        set({
                            phase: {
                                ...current,
                                older: { kind: "idle" },
                                problem: "The search timed out. Load older messages to continue.",
                            },
                        });
                        return;
                    }
                    const older: OlderMessages =
                        messageId !== undefined
                            ? { kind: "found", entryId: messageId }
                            : offset === 0
                              ? { kind: "idle" }
                              : { kind: "loading", scanned: phase.offset - offset };
                    set({ phase: { ...current, rows: [...rows, ...current.rows], offset, older } });
                    if (older.kind !== "loading") {
                        return;
                    }
                    before = offset;
                }
            } catch {
                const current = get().phase;
                if (!signal.aborted && current.kind === "conversation") {
                    set({
                        phase: {
                            ...current,
                            older: { kind: "idle" },
                            problem: "Could not read older messages. Try again.",
                        },
                    });
                }
            }
        };
        const stopOlder = () => {
            const phase = get().phase;
            if (phase.kind === "conversation" && phase.older.kind === "loading") {
                stopRequest();
                set({ phase: { ...phase, older: { kind: "idle" } } });
            }
        };
        return {
            copyText,
            readImage: (path, signal) => readHistoryImage(files, path, signal),
            agentLabel: agent.label,
            phase: { kind: "loading" },
            back: () => {
                close();
                if (listing === null) {
                    open();
                } else {
                    set({ phase: listing });
                }
            },
            open,
            loadMoreSessions,
            openSession: (session) => void openSession(session),
            loadOlder: () => void loadOlder(),
            stopOlder,
            close,
        };
    });
}
