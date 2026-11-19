import {
    NativeChatDisclosureContext,
    type NativeChatOlderPageResult,
    type NativeChatSavedRowContext,
    NativeChatTranscriptRow,
    useNativeChatDisclosures,
} from "virtual:clayton-orca-markdown";
import { Fragment, memo, useMemo } from "react";
import type { NativeChatBlock, NativeChatMessage } from "../../view-models/computer/orca/transcript-record.ts";
import type { TranscriptBlock, TranscriptRow } from "../../view-models/computer/transcript.ts";
import { TranscriptScroll } from "../utils/transcript-scroll.tsx";
import { OrcaReasoningMarkdownContext } from "./orca/history-renderer-runtime.tsx";
import { type SavedSection, savedActivity } from "./orca/transcript-activity.ts";
import {
    pairSavedTurn,
    type SavedToolPairing,
    savedToolResult,
    type TranscriptTurn,
    transcriptTurns,
} from "./orca/transcript-turns.ts";
import { TranscriptClipboard } from "./transcript-code-block.tsx";
import { TranscriptMarkdown } from "./transcript-markdown.tsx";
import { TranscriptTool, TranscriptToolResult } from "./transcript-tool.tsx";

export const SavedTranscript = memo(function SavedTranscript({
    rows,
    assistant,
    copyText,
    hasOlder,
    loadingOlder,
    loadOlder,
}: {
    readonly rows: readonly TranscriptRow[];
    readonly hasOlder: boolean;
    readonly loadingOlder: boolean;
    readonly loadOlder: () => Promise<NativeChatOlderPageResult>;
    readonly assistant: string;
    readonly copyText: (text: string) => Promise<void>;
}) {
    const disclosures = useNativeChatDisclosures();
    const turns = useMemo(() => transcriptTurns(rows), [rows]);
    return (
        <NativeChatDisclosureContext.Provider value={disclosures}>
            <OrcaReasoningMarkdownContext.Provider value={TranscriptMarkdown}>
                <TranscriptClipboard.Provider value={copyText}>
                    <TranscriptScroll
                        turns={turns}
                        hasOlder={hasOlder}
                        loadingOlder={loadingOlder}
                        loadOlder={loadOlder}
                        renderTurn={(turn, scrollToTop) => {
                            const tools = pairSavedTurn(turn.rows);
                            return (
                                <section
                                    aria-label={turn.hasPrompt ? "Conversation turn" : "Earlier activity"}
                                    className="border-t border-black/[0.06] pt-3"
                                >
                                    <TurnRows
                                        turn={turn}
                                        assistant={assistant}
                                        tools={tools}
                                        scrollToTop={scrollToTop}
                                    />
                                </section>
                            );
                        }}
                    />
                </TranscriptClipboard.Provider>
            </OrcaReasoningMarkdownContext.Provider>
        </NativeChatDisclosureContext.Provider>
    );
});

function TurnRows({
    turn,
    assistant,
    tools,
    scrollToTop,
}: {
    readonly turn: TranscriptTurn;
    readonly assistant: string;
    readonly tools: SavedToolPairing;
    readonly scrollToTop: (row: HTMLElement) => void;
}) {
    const context = useMemo<NativeChatSavedRowContext>(
        () => ({
            agentName: assistant,
            expandSignal: false,
            revealedDiff: null,
            taskListPredecessors: new Map<never, never>(),
            expandedTurnIds: new Set<never>(),
            onScrollMessageToTop: scrollToTop,
        }),
        [assistant, scrollToTop],
    );
    const sections = savedActivity(turn, tools);
    return (
        <ol className="flex flex-col gap-5">
            {sections.map((section) => (
                <li key={section.row.id} data-transcript-entry={section.row.id}>
                    <SavedMessage section={section} context={context} tools={tools} />
                </li>
            ))}
        </ol>
    );
}

function SavedMessage({
    section,
    context,
    tools,
}: {
    readonly section: SavedSection;
    readonly context: NativeChatSavedRowContext;
    readonly tools: SavedToolPairing;
}) {
    const { row, slot } = section;
    const { message, workRun, endsResponse, turnDiff } = slot;
    const prose = row.blocks.flatMap((block) => {
        const native = nativeProseBlock(block);
        return native === undefined ? [] : [native];
    });
    const nativeOnly = prose.length === row.blocks.length;
    const combineProse = row.role === "user" || nativeOnly;
    const renderMessage = (fragment: NativeChatMessage, response = endsResponse) => (
        <NativeChatTranscriptRow
            slot={{ ...slot, message: fragment, endsResponse: response, actionsHang: false, turnDiff: undefined }}
            context={context}
        />
    );
    const body =
        workRun !== undefined || !slot.drawsMessage || nativeOnly ? (
            <NativeChatTranscriptRow slot={slot} context={context} />
        ) : combineProse && prose.length > 0 ? (
            renderMessage({ ...message, blocks: prose })
        ) : null;
    const trailingDiff =
        turnDiff !== undefined && slot.drawsMessage && workRun === undefined && !nativeOnly ? (
            <NativeChatTranscriptRow slot={{ ...slot, drawsMessage: false, actionsHang: false }} context={context} />
        ) : null;
    const lastProse = row.blocks.findLastIndex((block) => nativeProseBlock(block) !== undefined);
    const extras =
        slot.drawsMessage && workRun === undefined && !nativeOnly
            ? row.blocks.map((block, position) => {
                  const id = [row.id, position].join(":");
                  const native = nativeProseBlock(block);
                  if (native !== undefined) {
                      return combineProse ? null : (
                          <Fragment key={id}>
                              {renderMessage(
                                  { ...message, id, blocks: [native] },
                                  position === lastProse ? endsResponse : false,
                              )}
                          </Fragment>
                      );
                  }
                  return <ExtraBlock key={id} id={id} block={block} tools={tools} renderMessage={renderMessage} />;
              })
            : null;
    if (row.role === "user" && row.blocks.some((block) => block.kind === "text" || block.kind === "attachment")) {
        return (
            <article aria-label="Your message">
                {body}
                {extras}
                {trailingDiff}
            </article>
        );
    }
    return (
        <div className="min-w-0">
            {row.role === "assistant" && prose.length > 0 && (
                <p className="mb-0.5 text-xs font-medium text-text-3">{context.agentName}</p>
            )}
            {body}
            {extras}
            {trailingDiff}
        </div>
    );
}

function nativeProseBlock(block: TranscriptBlock): NativeChatBlock | undefined {
    if (block.kind === "text") {
        return { type: "text", text: block.text };
    }
    return block.kind === "attachment" ? block.image : undefined;
}

function ExtraBlock({
    id,
    block,
    tools,
    renderMessage,
}: {
    readonly id: string;
    readonly block: TranscriptBlock;
    readonly tools: SavedToolPairing;
    readonly renderMessage: (message: NativeChatMessage) => React.ReactNode;
}) {
    switch (block.kind) {
        case "tool":
            return (
                <TranscriptTool
                    disclosureKey={id}
                    name={block.name}
                    input={block.input}
                    result={tools.resultByCall.get(block)}
                />
            );
        case "result":
            return <TranscriptToolResult result={savedToolResult(block)} disclosureKey={id} />;
        case "reasoning":
            return renderMessage({
                id,
                role: "reasoning",
                source: "transcript",
                timestamp: null,
                blocks: [{ type: "text", text: block.text }],
            });
        case "summary":
            return renderMessage({
                id,
                role: "system",
                source: "transcript",
                timestamp: null,
                blocks: [{ type: "text", presentation: "compaction", text: block.text }],
            });
        case "attachment":
        case "unknown":
            return <p className="break-words text-xs text-text-3">{block.label}</p>;
        case "text":
            return null;
    }
}
