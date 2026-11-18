import { ArrowLeft, ChevronRight, Folder, MessageSquare } from "lucide-react";
import { useStore } from "zustand";
import { SavedTranscript } from "../../components/history/saved-transcript.tsx";
import { TranscriptAssets } from "../../components/history/transcript-assets.tsx";
import { TranscriptScroll } from "../../components/utils/transcript-scroll.tsx";
import type { AgentHistoryStore } from "../../view-models/computer/agent-history-store.ts";
import { projectLabel } from "../../view-models/computer/history-session.ts";

const control =
    "inline-flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-zinc-300 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 disabled:opacity-50";
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function AgentHistoryPanel({
    store,
    onRevealFile,
}: {
    readonly store: AgentHistoryStore;
    readonly onRevealFile: (path: string) => void;
}) {
    const phase = useStore(store, (state) => state.phase);
    const { agentLabel, back, loadMoreSessions, openSession, loadOlder, stopOlder, copyText, readImage } =
        store.getState();
    return (
        <section aria-label={`${agentLabel} history`} className="flex h-full min-h-0 flex-col bg-[#101317]">
            {phase.kind === "unsupported" && (
                <p className="p-4 text-sm text-zinc-300">Update Clayton on this computer to browse agent history.</p>
            )}
            {phase.kind === "loading" && (
                <p role="status" className="p-4 text-sm text-zinc-400">
                    Loading saved sessions...
                </p>
            )}
            {phase.kind === "failed" && (
                <p role="alert" className="p-4 text-sm text-rose-300">
                    {phase.message}
                </p>
            )}
            {phase.kind === "sessions" && (
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2 py-3">
                    {phase.groups.length === 0 && (
                        <p className="px-2 text-sm text-zinc-400">No saved sessions found.</p>
                    )}
                    {phase.groups.map(({ project, label, sessions }) => (
                        <fieldset key={project ?? ""} aria-label={label} className="min-w-0">
                            <div
                                className="flex items-center gap-2 px-2.5 pb-1 text-xs font-semibold text-zinc-300"
                                title={project ?? undefined}
                            >
                                <Folder aria-hidden="true" className="size-3.5 shrink-0 text-zinc-400" />
                                <span className="truncate">{label}</span>
                            </div>
                            <ul className="space-y-0.5">
                                {sessions.map((session) => (
                                    <li key={session.path}>
                                        <button
                                            type="button"
                                            className="group flex w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 py-2 text-left outline-none hover:bg-white/7 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400"
                                            onClick={() => openSession(session)}
                                        >
                                            <MessageSquare
                                                aria-hidden="true"
                                                className="size-4 shrink-0 text-zinc-500"
                                            />
                                            <span className="min-w-0 flex-1">
                                                <span
                                                    className="block truncate text-sm font-medium text-zinc-100"
                                                    title={session.title}
                                                >
                                                    {session.title}
                                                </span>
                                                <span className="block text-xs text-zinc-400">
                                                    {dateFormat.format(session.modified)}
                                                </span>
                                            </span>
                                            <ChevronRight
                                                aria-hidden="true"
                                                className="size-4 shrink-0 text-zinc-500 group-hover:text-emerald-200"
                                            />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </fieldset>
                    ))}
                    {phase.sessions.length < phase.entries.length && (
                        <button
                            type="button"
                            className={control}
                            disabled={phase.loadingMore}
                            onClick={loadMoreSessions}
                        >
                            {phase.loadingMore ? "Loading..." : "Show more sessions"}
                        </button>
                    )}
                    {phase.truncated && (
                        <p className="px-2 text-xs text-zinc-400">Showing the most recent saved sessions.</p>
                    )}
                </div>
            )}
            {phase.kind === "conversation" && (
                <>
                    <div className="flex shrink-0 items-start gap-2 border-b border-white/8 px-3 py-2">
                        <button
                            type="button"
                            className={`${control} shrink-0 px-2`}
                            onClick={back}
                            aria-label="Back to sessions"
                            title="Back to sessions"
                        >
                            <ArrowLeft aria-hidden="true" className="size-4" />
                        </button>
                        <div className="min-w-0 flex-1">
                            <h3 className="truncate text-sm font-semibold text-zinc-100" title={phase.session.title}>
                                {phase.session.title}
                            </h3>
                            <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-zinc-400">
                                <span className="truncate" title={phase.session.project ?? undefined}>
                                    {projectLabel(phase.session.project)}
                                </span>
                                {phase.following && (
                                    <span className="inline-flex items-center gap-1 text-emerald-300">
                                        <span className="size-1.5 rounded-full bg-current" />
                                        Live
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>
                    {phase.older.kind === "loading" ? (
                        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 px-3 pt-1">
                            <span role="status" className="px-1 text-xs text-zinc-400">
                                {phase.older.scanned === 0
                                    ? "Searching earlier in this session..."
                                    : `Searching earlier in this session... ${(phase.older.scanned / (1024 * 1024)).toFixed(1)} MiB scanned`}
                            </span>
                            <button type="button" className={control} onClick={stopOlder}>
                                Stop search
                            </button>
                        </div>
                    ) : (
                        <>
                            {phase.offset > 0 && (
                                <div className="shrink-0 px-3 pt-1">
                                    <button type="button" className={control} onClick={loadOlder}>
                                        Load older messages
                                    </button>
                                </div>
                            )}
                            <p
                                role="status"
                                className={phase.offset === 0 ? "shrink-0 px-4 py-1 text-xs text-zinc-400" : "sr-only"}
                            >
                                {phase.offset === 0
                                    ? "Beginning of saved history"
                                    : phase.older.kind === "found"
                                      ? "Older messages loaded"
                                      : ""}
                            </p>
                        </>
                    )}
                    {phase.problem && (
                        <p role="alert" className="px-4 py-2 text-sm text-amber-200">
                            {phase.problem}
                        </p>
                    )}
                    <TranscriptScroll
                        key={phase.session.path}
                        firstEntry={phase.rows[0]?.id}
                        lastEntry={phase.rows.at(-1)?.id}
                        olderEntry={phase.older.kind === "found" ? phase.older.entryId : undefined}
                    >
                        <div className="mx-auto w-full max-w-3xl px-3 py-4 sm:px-5">
                            {phase.rows.length === 0 && (
                                <p className="text-sm text-zinc-400">
                                    {phase.offset > 0
                                        ? "No messages on this page. Load older messages to continue."
                                        : "No messages saved in this session yet."}
                                </p>
                            )}
                            <TranscriptAssets.Provider
                                value={{ project: phase.session.project, reveal: onRevealFile, readImage }}
                            >
                                <SavedTranscript rows={phase.rows} assistant={agentLabel} copyText={copyText} />
                            </TranscriptAssets.Provider>
                        </div>
                    </TranscriptScroll>
                </>
            )}
        </section>
    );
}
