import {
    claudeToolResultFailed,
    claudeToolResultText,
    isClaudeToolResultContent,
    isClaudeToolUseContent,
} from "./orca/claude-tool-content.ts";

export type TranscriptBlock =
    | { readonly kind: "text" | "reasoning" | "summary"; readonly text: string }
    | { readonly kind: "tool"; readonly callId: string | null; readonly name: string; readonly input: unknown }
    | { readonly kind: "result"; readonly callId: string | null; readonly failed: boolean; readonly text: string }
    | { readonly kind: "attachment"; readonly label: string }
    | { readonly kind: "unknown"; readonly label: string };

export interface TranscriptRow {
    readonly id: string;
    readonly role: "user" | "assistant" | "system";
    readonly blocks: readonly TranscriptBlock[];
}

export function record(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function textValue(value: unknown): string | null {
    return typeof value === "string" && value.trim() !== "" ? value : null;
}

// Adapts Orca's Claude content-block dispatch to Clayton's read-only display model.
function block(value: unknown): TranscriptBlock {
    if (typeof value === "string") {
        return { kind: "text", text: value };
    }
    if (!record(value)) {
        return { kind: "unknown", label: "Unknown content" };
    }
    if (value["type"] === "text" || value["type"] === "thinking") {
        return {
            kind: value["type"] === "text" ? "text" : "reasoning",
            text: textValue(value["thinking"] ?? value["text"]) ?? "",
        };
    }
    if (isClaudeToolUseContent(value)) {
        return {
            kind: "tool",
            name: textValue(value["name"]) ?? "Tool",
            callId: textValue(value["id"]),
            input: value["input"],
        };
    }
    if (isClaudeToolResultContent(value)) {
        return {
            kind: "result",
            callId: textValue(value["tool_use_id"]),
            failed: claudeToolResultFailed(value),
            text: claudeToolResultText(value["content"]),
        };
    }
    if (value["type"] === "image" || value["type"] === "document") {
        return { kind: "attachment", label: value["type"] === "image" ? "Image attachment" : "Document attachment" };
    }
    return { kind: "unknown", label: textValue(value["type"])?.slice(0, 80) ?? "Unknown content" };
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
    for (const [index, line] of text.split("\n").entries()) {
        let value: unknown;
        try {
            value = JSON.parse(line);
        } catch {
            continue;
        }
        if (!record(value) || value["isSidechain"] === true || value["isMeta"] === true) {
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
        } else if (value["type"] === "user" || value["type"] === "assistant") {
            const blocks = (Array.isArray(content) ? content : [content])
                .map(block)
                .filter(({ kind }) => kind !== "unknown");
            if (blocks.length > 0) {
                rows.push({ id, role: value["type"], blocks });
            }
        } else if (value["type"] === "system" && textValue(content) !== null) {
            rows.push({ id, role: "system", blocks: [block(content)] });
        }
    }
    return rows;
}
