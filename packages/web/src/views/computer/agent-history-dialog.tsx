import type { HistoryEntry } from "@clayton/client";
import { useStore } from "zustand";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import type { AgentHistoryStore } from "../../view-models/computer/agent-history-store.ts";
import type { TranscriptBlock, TranscriptRow } from "../../view-models/computer/transcript.ts";

function title(session: HistoryEntry): string {
    return session.parts.join(" / ").replace(/\.jsonl$/iu, "");
}

export function AgentHistoryDialog({
    store,
    onClose,
}: {
    readonly store: AgentHistoryStore;
    readonly onClose: () => void;
}) {
    const phase = useStore(store, (state) => state.phase);
    const { agents, back, loadSessions, openSession, loadOlder } = store.getState();
    return (
        <Dialog title="Agent history" description="Browse saved conversations on this computer." onClose={onClose}>
            <div className="max-h-[65dvh] space-y-3 overflow-y-auto">
                {phase.kind !== "agents" && (
                    <Button variant="secondary" onClick={back}>
                        Back
                    </Button>
                )}
                {phase.kind === "agents" &&
                    (agents.length === 0 ? (
                        <p>No agent history is enabled on this computer.</p>
                    ) : (
                        agents.map((agent) => (
                            <Button key={agent.id} variant="secondary" onClick={() => loadSessions(agent)}>
                                {agent.label}
                            </Button>
                        ))
                    ))}
                {phase.kind === "loading" && <p role="status">Reading saved history…</p>}
                {phase.kind === "failed" && <p role="alert">{phase.message}</p>}
                {phase.kind === "sessions" && (
                    <>
                        <h3 className="font-semibold">{phase.agent.label}</h3>
                        {phase.sessions.length === 0 && <p>No saved sessions found.</p>}
                        <ul className="space-y-2">
                            {phase.sessions.map((session) => (
                                <li key={session.parts.join("/")}>
                                    <button
                                        type="button"
                                        className="w-full rounded border border-white/10 p-2 text-left hover:bg-white/10"
                                        onClick={() => openSession(phase.agent, session)}
                                    >
                                        <span className="block break-all">{title(session)}</span>
                                        <span className="block text-xs text-zinc-400">
                                            {new Date(session.modified).toLocaleString()}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                        {phase.truncated && (
                            <p className="text-sm text-zinc-400">
                                Only the most recent sessions found in this scan are shown.
                            </p>
                        )}
                    </>
                )}
                {phase.kind === "conversation" && (
                    <>
                        <h3 className="break-all font-semibold">{title(phase.session)}</h3>
                        {phase.offset > 0 && (
                            <Button variant="secondary" disabled={phase.loadingOlder} onClick={loadOlder}>
                                {phase.loadingOlder ? "Loading…" : "Load older messages"}
                            </Button>
                        )}
                        {phase.problem && <p role="alert">{phase.problem}</p>}
                        {phase.rows.length === 0 && <p>No readable entries on this page.</p>}
                        <Transcript rows={phase.rows} assistant={phase.agent.label} />
                    </>
                )}
            </div>
        </Dialog>
    );
}

function Transcript({ rows, assistant }: { readonly rows: readonly TranscriptRow[]; readonly assistant: string }) {
    const toolNames = new Map<string, string>();
    for (const { blocks } of rows) {
        for (const block of blocks) {
            if (block.kind === "tool" && block.callId !== null) {
                toolNames.set(block.callId, block.name);
            }
        }
    }
    return (
        <ol aria-label="Saved conversation" className="space-y-3">
            {rows.map(({ id, role, blocks }) => (
                <li
                    key={id}
                    className={
                        role === "user"
                            ? "rounded-lg border border-sky-400/20 bg-sky-400/5 p-3"
                            : "rounded-lg border border-white/10 p-3"
                    }
                >
                    <p className="mb-1 text-xs font-semibold text-zinc-400">
                        {role === "user" ? "You" : role === "assistant" ? assistant : "Session event"}
                    </p>
                    {/* A saved transcript entry has a fixed, ordered block payload. */}
                    {blocks.map((block, position) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: blocks never reorder within a saved entry.
                        <Entry key={`${id}:${position}`} block={block} toolNames={toolNames} />
                    ))}
                </li>
            ))}
        </ol>
    );
}

function Entry({
    block,
    toolNames,
}: {
    readonly block: TranscriptBlock;
    readonly toolNames: ReadonlyMap<string, string>;
}) {
    switch (block.kind) {
        case "text":
            return <p className="my-1 whitespace-pre-wrap break-words">{block.text}</p>;
        case "tool":
            return <Details label={`Tool call · ${block.name}`} text={JSON.stringify(block.input, null, 2) ?? ""} />;
        case "result": {
            const name = block.callId === null ? undefined : toolNames.get(block.callId);
            const label = block.failed ? "Tool error" : "Tool result";
            return (
                <Details
                    label={name === undefined ? label : `${label} · ${name}`}
                    text={block.text}
                    failed={block.failed}
                />
            );
        }
        case "reasoning":
            return <Details label="Thinking" text={block.text} />;
        case "summary":
            return <Details label="Context summary" text={block.text} />;
        case "attachment":
        case "unknown":
            return <p className="break-words text-sm text-zinc-400">{block.label}</p>;
    }
}

function Details({
    label,
    text,
    failed = false,
}: {
    readonly label: string;
    readonly text: string;
    readonly failed?: boolean;
}) {
    return (
        <details className="my-2 rounded border border-white/10 px-2 py-1">
            <summary
                className={
                    failed ? "cursor-pointer break-words text-rose-300" : "cursor-pointer break-words text-zinc-300"
                }
            >
                {label}
            </summary>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{text}</pre>
        </details>
    );
}
