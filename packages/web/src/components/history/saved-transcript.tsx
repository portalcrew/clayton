import { memo } from "react";
import type { TranscriptBlock, TranscriptRow } from "../../view-models/computer/transcript.ts";
import { NativeChatUserMessageFold } from "../utils/NativeChatUserMessageFold.tsx";
import { transcriptTurns, turnFileChanges } from "./orca/transcript-turns.ts";
import { TranscriptClipboard } from "./transcript-code-block.tsx";
import { TranscriptDiffView } from "./transcript-diff-view.tsx";
import { TranscriptMarkdown } from "./transcript-markdown.tsx";
import { type SavedToolResult, TranscriptTool } from "./transcript-tool.tsx";

export const SavedTranscript = memo(function SavedTranscript({
    rows,
    assistant,
    copyText,
}: {
    readonly rows: readonly TranscriptRow[];
    readonly assistant: string;
    readonly copyText: (text: string) => Promise<void>;
}) {
    const matchedCalls = new Set<string>();
    const results = new Map<string, SavedToolResult[]>();
    for (const { blocks } of rows) {
        for (const block of blocks) {
            if (block.kind === "tool" && block.callId !== null) {
                matchedCalls.add(block.callId);
            }
            if (block.kind === "result" && block.callId !== null) {
                const existing = results.get(block.callId);
                if (existing === undefined) {
                    results.set(block.callId, [block]);
                } else {
                    existing.push(block);
                }
            }
        }
    }
    return (
        <TranscriptClipboard.Provider value={copyText}>
            <ol aria-label="Saved conversation" className="space-y-4">
                {transcriptTurns(rows).map((turn) => (
                    <li key={turn.id} className="border-t border-white/10 pt-3 first:border-0 first:pt-0">
                        <section aria-label={turn.hasPrompt ? "Conversation turn" : "Earlier activity"}>
                            <TurnRows
                                rows={turn.rows}
                                assistant={assistant}
                                results={results}
                                matchedCalls={matchedCalls}
                            />
                            <TurnChanges files={turnFileChanges(turn.rows, results)} />
                        </section>
                    </li>
                ))}
            </ol>
        </TranscriptClipboard.Provider>
    );
});

function TurnRows({
    rows,
    assistant,
    results,
    matchedCalls,
}: {
    readonly rows: readonly TranscriptRow[];
    readonly assistant: string;
    readonly matchedCalls: ReadonlySet<string>;
    readonly results: ReadonlyMap<string, readonly SavedToolResult[]>;
}) {
    const sections: { readonly id: string; readonly kind: "message" | "activity"; readonly rows: TranscriptRow[] }[] =
        [];
    for (const saved of rows) {
        const blocks = saved.blocks.filter(
            (block) => block.kind !== "result" || block.callId === null || !matchedCalls.has(block.callId),
        );
        if (blocks.length === 0) {
            continue;
        }
        const row = { ...saved, blocks };
        const kind = row.blocks.some(({ kind }) => kind === "text" || kind === "attachment") ? "message" : "activity";
        const previous = sections.at(-1);
        if (previous?.kind === "activity" && kind === "activity") {
            previous.rows.push(row);
        } else {
            sections.push({ id: row.id, kind, rows: [row] });
        }
    }
    return (
        <ol className="space-y-3">
            {sections.map((section) => {
                if (section.rows.length > 1) {
                    return (
                        <li key={section.id} data-transcript-entry={section.id}>
                            <details className="rounded-md border border-white/8 bg-white/3 px-2.5 py-1.5">
                                <summary className="cursor-pointer text-xs text-zinc-300 focus-visible:outline-emerald-400">
                                    Agent activity ({section.rows.length})
                                </summary>
                                <div className="pt-1">
                                    {section.rows.map((row) => (
                                        <Message key={row.id} row={row} assistant={assistant} results={results} />
                                    ))}
                                </div>
                            </details>
                        </li>
                    );
                }
                const row = section.rows[0];
                return (
                    row && (
                        <li key={section.id} data-transcript-entry={section.id}>
                            <Message row={row} assistant={assistant} results={results} />
                        </li>
                    )
                );
            })}
        </ol>
    );
}

function TurnChanges({ files }: { readonly files: ReturnType<typeof turnFileChanges> }) {
    if (files.length === 0) {
        return null;
    }
    return (
        <details className="mt-2 rounded-md border border-white/10 bg-white/3 px-2.5 py-1.5">
            <summary className="cursor-pointer text-xs font-medium text-zinc-300">
                {files.length === 1 ? "1 changed file" : files.length.toString().concat(" changed files")}
            </summary>
            <ul className="my-1 space-y-1">
                {files.map(({ path, lines, added, removed }) => (
                    <li key={path}>
                        <details>
                            <summary title={path} className="cursor-pointer py-1 text-xs text-zinc-300">
                                <span className="mr-2 font-mono [overflow-wrap:anywhere]">
                                    {path.split(/[\\/]/u).at(-1) ?? path}
                                </span>
                                <span className="mr-1 text-emerald-200">{`+${added}`}</span>
                                <span className="text-rose-200">{`-${removed}`}</span>
                            </summary>
                            <TranscriptDiffView lines={lines} wrapped />
                        </details>
                    </li>
                ))}
            </ul>
        </details>
    );
}

function Message({
    row,
    assistant,
    results,
}: {
    readonly row: TranscriptRow;
    readonly assistant: string;
    readonly results: ReadonlyMap<string, readonly SavedToolResult[]>;
}) {
    const { id, role, blocks } = row;
    const message = role !== "system" && blocks.some(({ kind }) => kind === "text" || kind === "attachment");
    const markdown = blocks.flatMap((block) => (block.kind === "text" ? [block.text] : [])).join("\n\n");
    const content = blocks.map((block, position) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: blocks retain their order within a saved record.
        <Entry key={`${id}:${position}`} block={block} results={results} />
    ));
    return (
        <div
            className={
                message && role === "user" ? "ml-auto w-fit max-w-[92%] rounded-xl bg-[#222b33] px-3 py-2" : "min-w-0"
            }
        >
            {message && (
                <p className="mb-0.5 text-xs font-medium text-zinc-400">{role === "user" ? "You" : assistant}</p>
            )}
            {role === "user" && message ? (
                <NativeChatUserMessageFold markdown={markdown}>{content}</NativeChatUserMessageFold>
            ) : (
                content
            )}
        </div>
    );
}

function Entry({
    block,
    results,
}: {
    readonly block: TranscriptBlock;
    readonly results: ReadonlyMap<string, readonly SavedToolResult[]>;
}) {
    switch (block.kind) {
        case "text":
            return <TranscriptMarkdown text={block.text} />;
        case "tool":
            return (
                <TranscriptTool
                    name={block.name}
                    input={block.input}
                    results={block.callId === null ? [] : (results.get(block.callId) ?? [])}
                />
            );
        case "result":
            return (
                <Details label={block.failed ? "Tool error" : "Tool result"} text={block.text} failed={block.failed} />
            );
        case "reasoning":
            return <Details label="Thinking" text={block.text} />;
        case "summary":
            return <Details label="Context summary" text={block.text} />;
        case "attachment":
        case "unknown":
            return <p className="break-words text-xs text-zinc-400">{block.label}</p>;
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
        <details className="my-1 min-w-0 rounded-md bg-white/4 px-2.5 py-1.5">
            <summary
                className={`cursor-pointer break-words text-xs focus-visible:outline-emerald-400 ${failed ? "text-rose-300" : "text-zinc-400"}`}
            >
                {label}
            </summary>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-xs text-zinc-300 [overflow-wrap:anywhere]">
                {text}
            </pre>
        </details>
    );
}
