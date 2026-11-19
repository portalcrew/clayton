import { ArrowLeft, ChevronRight, Folder, MessageSquare } from "lucide-react";
import { lazy, Suspense } from "react";
import { useStore } from "zustand";
import { TranscriptAssets } from "../../components/history/transcript-assets.tsx";
import type { AgentHistoryStore } from "../../view-models/computer/agent-history-store.ts";
import { projectLabel } from "../../view-models/computer/history-session.ts";

const SavedTranscript = lazy(() =>
    import("../../components/history/saved-transcript.tsx").then((module) => ({ default: module.SavedTranscript })),
);

const control =
    "inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-13 font-medium text-text-2 outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground active:bg-fill-4 disabled:opacity-50 pointer-coarse:min-h-11";
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function AgentHistoryPanel({
    store,
    onRevealFile,
}: {
    readonly store: AgentHistoryStore;
    readonly onRevealFile: (path: string) => void;
}) {
    const phase = useStore(store, (state) => state.phase);
    const { agentLabel, back, loadMoreSessions, openSession, loadOlder, copyText, readImage } = store.getState();
    return (
        <section aria-label={`${agentLabel} history`} className="flex h-full min-h-0 flex-col bg-background">
            {phase.kind === "unsupported" && (
                <p className="p-4 text-13 text-text-2">Update Clayton on this computer to browse agent history.</p>
            )}
            {phase.kind === "loading" && (
                <p role="status" className="p-4 text-13 text-text-3 motion-safe:animate-delayed-reveal">
                    Loading saved sessions...
                </p>
            )}
            {phase.kind === "failed" && (
                <p role="alert" className="p-4 text-13 text-destructive">
                    {phase.message}
                </p>
            )}
            {phase.kind === "sessions" && (
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2 py-3">
                    {phase.pendingTitles.size > 0 && (
                        <p role="status" className="px-3 text-12 text-text-3">
                            Reading session titles...
                        </p>
                    )}
                    {phase.groups.length === 0 && <p className="px-3 text-13 text-text-3">No saved sessions found.</p>}
                    {phase.groups.map(({ project, label, sessions }) => (
                        <fieldset key={project ?? ""} aria-label={label} className="min-w-0">
                            <div
                                className="flex items-center gap-2 px-3 pb-1 text-12 font-medium text-text-3"
                                title={project ?? undefined}
                            >
                                <Folder aria-hidden="true" className="size-3.5 shrink-0 text-text-4" />
                                <span className="truncate">{label}</span>
                            </div>
                            <ul className="space-y-0.5">
                                {sessions.map((session) => (
                                    <li key={session.path}>
                                        <button
                                            type="button"
                                            title={session.title === "Untitled session" ? session.name : undefined}
                                            className="group flex w-full min-w-0 items-center gap-2.5 px-3 py-2 text-left rounded-[16px] outline-none transition-colors duration-150 hover:bg-fill-2"
                                            onClick={() => openSession(session)}
                                        >
                                            <MessageSquare aria-hidden="true" className="size-4 shrink-0 text-text-3" />
                                            <span className="min-w-0 flex-1">
                                                <span
                                                    className="block truncate text-14 font-medium text-foreground"
                                                    title={session.title}
                                                >
                                                    {session.title}
                                                </span>
                                                <span className="block text-12 text-text-3">
                                                    {dateFormat.format(session.modified)}
                                                </span>
                                            </span>
                                            <ChevronRight
                                                aria-hidden="true"
                                                className="size-4 shrink-0 text-text-4 group-hover:text-text-3"
                                            />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </fieldset>
                    ))}
                    {phase.sessions.length < phase.entries.length && (
                        <button type="button" className={control} onClick={loadMoreSessions}>
                            Show more sessions
                        </button>
                    )}
                    {phase.truncated && (
                        <p className="px-3 text-12 text-text-3">Showing the most recent saved sessions.</p>
                    )}
                </div>
            )}
            {phase.kind === "conversation" && (
                <>
                    <div className="flex shrink-0 items-start gap-2 border-b border-black/[0.06] px-2 py-2 max-sm:items-center max-sm:py-0.5">
                        <button
                            type="button"
                            className={`${control} size-9 shrink-0 justify-center px-0 pointer-coarse:size-11`}
                            onClick={back}
                            aria-label="Back to sessions"
                            title="Back to sessions"
                        >
                            <ArrowLeft aria-hidden="true" className="size-4" />
                        </button>
                        <div className="min-w-0 flex-1">
                            <h3
                                className="truncate pt-0.5 text-14 font-semibold text-foreground max-sm:pt-0"
                                title={phase.session.title}
                            >
                                {phase.session.title}
                            </h3>
                            <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-12 text-text-3 max-sm:flex-nowrap">
                                <span className="truncate" title={phase.session.project ?? undefined}>
                                    {projectLabel(phase.session.project)}
                                </span>
                                {phase.following && (
                                    <span className="inline-flex items-center gap-1 font-medium text-success">
                                        <span className="size-1.5 rounded-full bg-current" />
                                        Live
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>
                    {phase.older.kind === "failed" && (
                        <p role="alert" className="px-4 py-2 text-13 text-warning-ink">
                            {phase.older.message}
                        </p>
                    )}
                    {phase.problem && (
                        <p role="alert" className="px-4 py-2 text-13 text-warning-ink">
                            {phase.problem}
                        </p>
                    )}
                    <Suspense
                        fallback={
                            <p
                                role="status"
                                className="px-4 py-2 text-13 text-text-3 motion-safe:animate-delayed-reveal"
                            >
                                Loading conversation...
                            </p>
                        }
                    >
                        <TranscriptAssets.Provider
                            value={{ project: phase.session.project, reveal: onRevealFile, readImage }}
                        >
                            <SavedTranscript
                                key={phase.generation}
                                rows={phase.rows}
                                assistant={agentLabel}
                                copyText={copyText}
                                hasOlder={phase.offset > 0}
                                loadingOlder={phase.older.kind === "loading"}
                                loadOlder={loadOlder}
                            />
                        </TranscriptAssets.Provider>
                    </Suspense>
                </>
            )}
        </section>
    );
}
