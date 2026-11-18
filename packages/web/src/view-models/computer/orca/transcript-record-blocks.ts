// From stablyai/orca at 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
// src/main/native-chat/transcript-decoding/transcript-record-blocks.ts
import {
    claudeToolResultFailed,
    claudeToolResultText,
    isClaudeToolResultContent,
    isClaudeToolUseContent,
} from "./claude-tool-content.ts";
import {
    asRecord,
    extractString,
    type NativeChatBlock,
    type NativeChatImageRefBlock,
    type NativeChatToolResultBlock,
} from "./transcript-record.ts";

export function toolResultOutput(value: unknown): string {
    if (typeof value === "string") {
        return value;
    }
    if (!Array.isArray(value)) {
        const record = asRecord(value);
        if (record) {
            const text = extractString(record["text"]) ?? extractString(record["content"]);
            if (text) {
                return text;
            }
        }
        return value === undefined || value === null ? "" : JSON.stringify(value);
    }
    const parts: string[] = [];
    for (const item of value) {
        if (typeof item === "string") {
            parts.push(item);
            continue;
        }
        const record = asRecord(item);
        const text = extractString(record?.["text"]) ?? extractString(record?.["content"]);
        if (text) {
            parts.push(text);
        }
    }
    return parts.join("\n");
}

// Keep the saved-history reasoning marker, attachment fallback and tool-error classification.
export function claudeContentBlocks(content: unknown): NativeChatBlock[] {
    if (typeof content === "string") {
        const text = content.trim();
        return text ? [{ type: "text", text: content }] : [];
    }
    if (!Array.isArray(content)) {
        return [];
    }
    const blocks: NativeChatBlock[] = [];
    for (const item of content) {
        if (typeof item === "string") {
            if (item.trim()) {
                blocks.push({ type: "text", text: item });
            }
            continue;
        }
        const record = asRecord(item);
        if (!record) {
            continue;
        }
        const block = claudeContentBlock(record);
        if (block) {
            blocks.push(block);
        }
    }
    return blocks;
}

function claudeContentBlock(record: Record<string, unknown>): NativeChatBlock | null {
    switch (record["type"]) {
        case "text": {
            const text = extractString(record["text"]);
            return text ? { type: "text", text } : null;
        }
        case "thinking": {
            // The read-only view also keeps reasoning collapsed in mixed messages.
            const text = extractString(record["thinking"]) ?? extractString(record["text"]);
            return text ? { type: "text", text, presentation: "reasoning" } : null;
        }
        case "tool_use": {
            const name = extractString(record["name"]) ?? "Tool";
            const callId = extractString(record["id"]);
            return { type: "tool-call", name, input: record["input"], ...(callId ? { callId } : {}) };
        }
        case "tool_result":
            return toolResultBlock(record);
        case "image":
            return imageRefBlock(record) ?? { type: "image-ref" };
        case "document":
            return { type: "document-ref" };
        default: {
            if (isClaudeToolUseContent(record)) {
                return {
                    type: "tool-call",
                    name: String(record["name"]),
                    input: record["input"],
                    callId: String(record["id"]),
                };
            }
            if (isClaudeToolResultContent(record)) {
                return {
                    type: "tool-result",
                    callId: String(record["tool_use_id"]),
                    output: claudeToolResultText(record["content"]),
                    ...(claudeToolResultFailed(record) ? { isError: true } : {}),
                };
            }
            return null;
        }
    }
}

function toolResultBlock(record: Record<string, unknown>): NativeChatToolResultBlock {
    const callId = extractString(record["tool_use_id"]);
    return {
        type: "tool-result",
        output: claudeToolResultText(record["content"]),
        ...(callId ? { callId } : {}),
        ...(claudeToolResultFailed(record) ? { isError: true } : {}),
    };
}

function imageRefBlock(record: Record<string, unknown>): NativeChatImageRefBlock | null {
    const source = asRecord(record["source"]);
    const url = extractString(source?.["url"]) ?? extractString(record["url"]);
    const path = extractString(record["path"]);
    const alt = extractString(record["alt"]) ?? undefined;
    if (!url && !path) {
        return null;
    }
    return {
        type: "image-ref",
        ...(path ? { path } : {}),
        ...(url ? { url } : {}),
        ...(alt ? { alt } : {}),
    };
}
