import { decodeClaudeTranscriptLine } from "virtual:clayton-orca-history";
import { historyRecords } from "./history-records.ts";
import { type NativeChatBlock, type NativeChatMessage, record } from "./orca/transcript-record.ts";

export { record } from "./orca/transcript-record.ts";

export type TranscriptBlock =
    | { readonly kind: "text" | "reasoning" | "summary"; readonly text: string }
    | { readonly kind: "tool"; readonly callId: string | null; readonly name: string; readonly input: unknown }
    | { readonly kind: "result"; readonly callId: string | null; readonly failed: boolean; readonly text: string }
    | {
          readonly kind: "attachment";
          readonly label: string;
          readonly image?: Extract<NativeChatBlock, { readonly type: "image-ref" }>;
      }
    | { readonly kind: "unknown"; readonly label: string };

export interface TranscriptRow {
    readonly id: string;
    readonly role: "user" | "assistant" | "system";
    readonly blocks: readonly TranscriptBlock[];
}

export function textValue(value: unknown): string | null {
    return typeof value === "string" && value.trim() !== "" ? value : null;
}

function historyBlock(block: NativeChatBlock, reasoning = false): TranscriptBlock {
    switch (block.type) {
        case "text":
            if (block.presentation === "compaction") {
                return { kind: "summary", text: block.text };
            }
            return { kind: reasoning || block.presentation === "reasoning" ? "reasoning" : "text", text: block.text };
        case "tool-call":
            return { kind: "tool", callId: block.callId ?? null, name: block.name, input: block.input };
        case "tool-result":
            return { kind: "result", callId: block.callId ?? null, failed: block.isError === true, text: block.output };
        case "image-ref":
            return { kind: "attachment", label: "Image attachment", image: block };
        case "document-ref":
            return { kind: "attachment", label: "Document attachment" };
    }
}

export function historyRow(message: NativeChatMessage, id = message.id): TranscriptRow {
    const role = message.role === "tool" ? "system" : message.role === "reasoning" ? "assistant" : message.role;
    return { id, role, blocks: message.blocks.map((block) => historyBlock(block, message.role === "reasoning")) };
}

export function claudeUserMessage(value: Record<string, unknown>): unknown {
    if (value["type"] !== "user" || value["isMeta"] === true || value["isSidechain"] === true) {
        return undefined;
    }
    return claudeContent(value);
}

function claudeContent(value: Record<string, unknown>): unknown {
    return record(value["message"]) ? value["message"]["content"] : value["content"];
}

export function lastDialogueId(rows: readonly TranscriptRow[]): string | undefined {
    return rows.findLast(
        ({ role, blocks }) => role !== "system" && blocks.some(({ kind }) => kind === "text" || kind === "attachment"),
    )?.id;
}

export function decodeClaudeTranscript(text: string, pageOffset: number): readonly TranscriptRow[] {
    const rows: TranscriptRow[] = [];
    for (const { index, line, value } of historyRecords(text)) {
        if (value["isSidechain"] === true) {
            continue;
        }
        const id = `${pageOffset}:${index}`;
        const content = claudeContent(value);
        if (value["isCompactSummary"] === true || value["type"] === "summary") {
            rows.push({
                id,
                role: "system",
                blocks: [
                    { kind: "summary", text: textValue(value["summary"] ?? content) ?? "Conversation compacted." },
                ],
            });
        } else if (value["type"] === "system" && typeof content === "string" && content.trim() !== "") {
            if (value["isMeta"] !== true) {
                rows.push({ id, role: "system", blocks: [{ kind: "text", text: content }] });
            }
        } else {
            const input = claudeHistoryInput(value, content);
            const message = decodeClaudeTranscriptLine(input === value ? line : JSON.stringify(input), id);
            if (message !== null) {
                rows.push(historyRow(message, id));
            }
        }
    }
    return rows;
}

function claudeHistoryInput(value: Record<string, unknown>, content: unknown): Record<string, unknown> {
    const message = value["message"];
    if (content === undefined || (record(message) && !record(content))) {
        return value;
    }
    return {
        ...value,
        message: { ...(record(message) ? message : {}), content: record(content) ? [content] : content },
    };
}
