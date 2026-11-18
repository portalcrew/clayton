import type { FileClient, FileSearchEntry } from "@clayton/client";
import { createStore } from "zustand/vanilla";
import { type HistoryAgent, type HistoryAgentId, historyAgents, selectHistoryReader } from "./history-agents.ts";
import { readHistoryImage } from "./history-image.ts";
import { previousHistoryOffset, readHistoryWindow } from "./history-pagination.ts";
import { groupSessions, type HistorySession, sessionDetails } from "./history-session.ts";
import { lastDialogueId, type TranscriptRow } from "./transcript.ts";

const sessionBatch = 24;
type OlderMessages =
    | { readonly kind: "idle" }
    | { readonly kind: "loading"; readonly scanned: number }
    | { readonly kind: "found"; readonly entryId: string };

interface HistoryCursor {
    readonly offset: number;
    readonly identity: string;
    readonly modified: number;
}

interface SessionList {
    readonly kind: "sessions";
    readonly entries: readonly FileSearchEntry[];
    readonly sessions: readonly HistorySession[];
    readonly groups: ReturnType<typeof groupSessions>;
    readonly truncated: boolean;
    readonly pendingTitles: ReadonlySet<string>;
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
    const agent: HistoryAgent = historyAgents[agentId];
    let pending: AbortController | null = null;
    let watching: AbortController | null = null;
    let titles: AbortController | null = null;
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
        const stopConversation = () => {
            stopRequest();
            stopFollowing();
        };
        const stopTitles = () => {
            titles?.abort();
            titles = null;
        };
        const close = () => {
            stopConversation();
            stopTitles();
        };
        const begin = () => {
            stopRequest();
            pending = new AbortController();
            return pending.signal;
        };
        const publishTitle = (session: HistorySession) => {
            if (listing === null || !listing.pendingTitles.has(session.path)) {
                return;
            }
            const sessions = listing.sessions.map((item) => (item.path === session.path ? session : item));
            const pendingTitles = new Set(listing.pendingTitles);
            pendingTitles.delete(session.path);
            listing = { ...listing, sessions, groups: groupSessions(sessions), pendingTitles };
            const phase = get().phase;
            if (phase.kind === "sessions") {
                set({ phase: listing });
            } else if (phase.kind === "conversation" && phase.session.path === session.path) {
                set({ phase: { ...phase, session } });
            }
        };
        const readSessionTitles = async (list: SessionList, signal: AbortSignal) => {
            if ("paged" in agent) {
                return;
            }
            const { metadata, enrichTitle, archive } = agent;
            const entries = list.sessions.filter((session) => list.pendingTitles.has(session.path));
            for (let index = 0; index < entries.length && !signal.aborted; index += 3) {
                await Promise.all(
                    entries.slice(index, index + 3).map(async (entry) => {
                        const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
                        const head = await (archive?.matches(entry.path)
                            ? archive.readHead(files, entry.path, deadline)
                            : files
                                  .readRange(entry.path, 0, deadline)
                                  .then(({ bytes }) => new TextDecoder().decode(bytes))
                        ).catch(() => "");
                        if (signal.aborted) {
                            return;
                        }
                        const session =
                            enrichTitle === undefined
                                ? sessionDetails(metadata, entry, head)
                                : await enrichTitle(entry, head, signal).catch(() => entry);
                        if (!signal.aborted) {
                            publishTitle(session);
                        }
                    }),
                );
            }
        };
        const showSessionBatch = (list: SessionList) => {
            if ("paged" in agent) {
                return;
            }
            const { metadata } = agent;
            stopTitles();
            const entries = list.entries.slice(list.sessions.length, list.sessions.length + sessionBatch);
            const sessions = [...list.sessions, ...entries.map((entry) => sessionDetails(metadata, entry, ""))];
            const pendingTitles = new Set([...list.pendingTitles, ...entries.map(({ path }) => path)]);
            listing = { ...list, sessions, groups: groupSessions(sessions), pendingTitles };
            set({ phase: listing });
            if (pendingTitles.size > 0) {
                titles = new AbortController();
                void readSessionTitles(listing, titles.signal);
            }
        };
        const open = () => {
            close();
            const home = files.home();
            if (home === null) {
                set({ phase: { kind: "unsupported" } });
                return;
            }
            listing = null;
            const signal = begin();
            set({ phase: { kind: "loading" } });
            if ("paged" in agent) {
                if (!agent.paged.supports(files)) {
                    set({ phase: { kind: "unsupported" } });
                    return;
                }
                void agent.paged.list(files, home, signal).then(
                    ({ sessions, truncated }) => {
                        if (!signal.aborted) {
                            listing = {
                                kind: "sessions",
                                entries: sessions,
                                sessions,
                                groups: groupSessions(sessions),
                                truncated,
                                pendingTitles: new Set(),
                            };
                            set({ phase: listing });
                        }
                    },
                    () => {
                        if (!signal.aborted) {
                            set({ phase: { kind: "failed", message: "Could not list saved sessions." } });
                        }
                    },
                );
                return;
            }
            void agent.discover(files, home, signal).then(
                ({ entries, truncated }) => {
                    if (!signal.aborted) {
                        showSessionBatch({
                            kind: "sessions",
                            entries,
                            sessions: [],
                            groups: [],
                            truncated,
                            pendingTitles: new Set(),
                        });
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
            if (phase.kind === "sessions" && phase.sessions.length < phase.entries.length) {
                showSessionBatch(phase);
            }
        };
        const openSession = async (session: HistorySession) => {
            stopConversation();
            const controller = new AbortController();
            watching = controller;
            const { signal } = controller;
            const reader = selectHistoryReader(agent, session.path);
            if (reader.kind === "page") {
                set({ phase: { kind: "loading" } });
                try {
                    const {
                        rows,
                        offset,
                        session: parsedSession,
                    } = await reader.readPage(files, session, Number.MAX_SAFE_INTEGER, signal);
                    if (!signal.aborted) {
                        set({
                            phase: {
                                kind: "conversation",
                                session: parsedSession ?? session,
                                rows,
                                offset,
                                older: { kind: "idle" },
                                following: false,
                                problem: null,
                            },
                        });
                    }
                } catch {
                    if (!signal.aborted) {
                        set({ phase: { kind: "failed", message: "Could not read the saved conversation." } });
                    }
                }
                return;
            }
            const { decode } = reader;
            let cursor: HistoryCursor | null = null;
            let dirty = false;
            let draining = false;
            let following = false;
            const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
            const snapshot = async () => {
                const page = await files.readTail(session.path, undefined, true, signal);
                const count = following ? page.bytes.lastIndexOf(10) + 1 : page.bytes.length;
                let rows = await decode(text(page.bytes.subarray(0, count)), page.offset, signal);
                let offset = previousHistoryOffset(page);
                if (lastDialogueId(rows) === undefined && offset > 0) {
                    const earlier = await readHistoryWindow(files, decode, session.path, offset, signal, true);
                    offset = earlier.offset;
                    rows = [...earlier.rows, ...rows];
                }
                if (!signal.aborted) {
                    stopRequest();
                    cursor = { offset: page.offset + count, identity: page.identity, modified: page.modified };
                    set({
                        phase: {
                            kind: "conversation",
                            session: listing?.sessions.find(({ path }) => path === session.path) ?? session,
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
                        const before: HistoryCursor = cursor;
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
                        const count = page.bytes.lastIndexOf(10) + 1;
                        const rows = await decode(text(page.bytes.subarray(0, count)), page.offset, signal);
                        if (signal.aborted) {
                            return;
                        }
                        cursor = { offset: page.offset + count, identity: page.identity, modified: page.modified };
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
            const reader = selectHistoryReader(agent, phase.session.path);
            let before = phase.offset;
            const seen = new Set([before]);
            try {
                while (before > 0 && !signal.aborted) {
                    const { rows, offset } =
                        reader.kind === "page"
                            ? await reader.readPage(files, phase.session, before, signal)
                            : await readHistoryWindow(files, reader.decode, phase.session.path, before, signal);
                    const messageId = lastDialogueId(rows);
                    const current = get().phase;
                    if (signal.aborted || current.kind !== "conversation") {
                        return;
                    }
                    if (seen.has(offset) || (reader.kind === "window" && offset > before)) {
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
                              : { kind: "loading", scanned: reader.kind === "window" ? phase.offset - offset : 0 };
                    set({ phase: { ...current, rows: [...rows, ...current.rows], offset, older } });
                    if (older.kind !== "loading") {
                        return;
                    }
                    seen.add(offset);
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
                stopConversation();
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
