// From stablyai/orca at 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
// src/main/native-chat/transcript-decoding/transcript-line-decoders-codex.ts
import {
    asRecord,
    CODEX_EVENT_TURN_ABORTED,
    extractString,
    NATIVE_CHAT_INTERRUPTED_STATUS_TEXT,
    type NativeChatBlock,
    type NativeChatMessage,
    timestampMs,
} from "./transcript-record.ts";

import { toolResultOutput } from "./transcript-record-blocks.ts";

// Clayton passes its already-decoded records and keeps its existing text, image and error fallbacks.
export function decodeCodexTranscriptRecord(
    record: Record<string, unknown>,
    fallbackId: string,
    options?: { historyImport: true },
): NativeChatMessage | null {
    const payload = asRecord(record["payload"]);
    if (!payload) {
        const id = extractString(record["id"]) ?? fallbackId;
        return codexUnwrappedResponseItem(record, id, parseTimestamp(record["timestamp"]));
    }
    const timestamp = parseTimestamp(record["timestamp"]);
    const baseId = extractString(payload["id"]) ?? fallbackId;

    if (record["type"] === "response_item") {
        return codexResponseItem(payload, baseId, timestamp);
    }
    if (record["type"] === "event_msg") {
        return codexEventMessage(payload, baseId, timestamp, options?.historyImport === true);
    }
    return null;
}

function codexUnwrappedResponseItem(
    record: Record<string, unknown>,
    id: string,
    timestamp: number | null,
): NativeChatMessage | null {
    if (record["type"] !== "message") {
        return codexResponseItem(record, id, timestamp);
    }
    const role = record["role"] === "assistant" ? "assistant" : record["role"] === "user" ? "user" : null;
    const decodedBlocks = codexTurnItemBlocks(record["content"]);
    const blocks = role === "user" ? decodedBlocks.filter((block) => !isSkillContext(block)) : decodedBlocks;
    return role && blocks.length > 0 ? { id, role, blocks, timestamp, source: "transcript" } : null;
}

function codexResponseItem(
    payload: Record<string, unknown>,
    id: string,
    timestamp: number | null,
): NativeChatMessage | null {
    if (payload["type"] === "message") {
        const role = payload["role"] === "assistant" ? "assistant" : payload["role"] === "user" ? "user" : null;
        if (!role) {
            return null;
        }
        const decodedBlocks = codexTurnItemBlocks(
            typeof payload["content"] === "string" ? [payload["content"]] : payload["content"],
        );
        const blocks = role === "user" ? decodedBlocks.filter((block) => !isSkillContext(block)) : decodedBlocks;
        if (blocks.length === 0) {
            return null;
        }
        return { id, role, blocks, timestamp, source: "transcript" };
    }
    if (payload["type"] === "reasoning") {
        const text = extractString(payload["text"]) ?? codexSummaryText(payload["summary"]);
        if (!text) {
            return null;
        }
        return {
            id,
            role: "reasoning",
            blocks: [{ type: "text", text }],
            timestamp,
            source: "transcript",
        };
    }
    if (
        payload["type"] === "function_call" ||
        payload["type"] === "local_shell_call" ||
        payload["type"] === "custom_tool_call"
    ) {
        const name = extractString(payload["name"]) ?? (payload["type"] === "local_shell_call" ? "Shell" : "Tool");
        const callId = extractString(payload["call_id"]);
        return {
            id,
            role: "assistant",
            blocks: [{ type: "tool-call", name, input: codexCallInput(payload), ...(callId ? { callId } : {}) }],
            timestamp,
            source: "transcript",
        };
    }
    if (payload["type"] === "function_call_output" || payload["type"] === "custom_tool_call_output") {
        return {
            id,
            role: "tool",
            blocks: [
                codexToolResult(payload["output"], extractString(payload["call_id"]), payload["is_error"] === true),
            ],
            timestamp,
            source: "transcript",
        };
    }
    return null;
}

// Explicit skill expansions are model context, not the user's recorded prompt.
function isSkillContext(block: NativeChatBlock): boolean {
    return block.type === "text" && block.text.trimStart().slice(0, 7).toLowerCase() === "<skill>";
}

function codexEventMessage(
    payload: Record<string, unknown>,
    id: string,
    timestamp: number | null,
    historyImport: boolean,
): NativeChatMessage | null {
    if (payload["type"] === CODEX_EVENT_TURN_ABORTED) {
        return {
            id,
            role: "system",
            blocks: [{ type: "text", text: NATIVE_CHAT_INTERRUPTED_STATUS_TEXT }],
            timestamp,
            source: "transcript",
        };
    }
    // Legacy rollouts persist this event; paginated rollouts persist a ContextCompaction item instead.
    if (payload["type"] === "context_compacted") {
        return codexCompactionMarker(id, timestamp);
    }
    if (payload["type"] === "item_completed") {
        return codexCompletedTurnItem(payload, id, timestamp, historyImport);
    }
    if (payload["type"] === "user_message") {
        const text = extractString(payload["message"]);
        return text ? { id, role: "user", blocks: [{ type: "text", text }], timestamp, source: "transcript" } : null;
    }
    if (payload["type"] === "agent_message") {
        const text = extractString(payload["message"]);
        return text
            ? { id, role: "assistant", blocks: [{ type: "text", text }], timestamp, source: "transcript" }
            : null;
    }
    return null;
}

function codexCompletedTurnItem(
    payload: Record<string, unknown>,
    fallbackId: string,
    timestamp: number | null,
    historyImport: boolean,
): NativeChatMessage | null {
    const item = asRecord(payload["item"]);
    if (!item) {
        return null;
    }
    const id = extractString(item["id"]) ?? fallbackId;
    if (historyImport && item["type"] === "Reasoning") {
        return codexResponseItem(
            {
                type: "reasoning",
                text: codexSummaryText(item["summary_text"]) ?? codexSummaryText(item["raw_content"]),
            },
            id,
            timestamp,
        );
    }
    if (item["type"] === "ContextCompaction") {
        return codexCompactionMarker(id, timestamp);
    }
    const blocks = codexTurnItemBlocks(item["content"]);
    if (blocks.length === 0) {
        return null;
    }
    if (item["type"] === "UserMessage" || item["type"] === "user_message") {
        return { id, role: "user", blocks, timestamp, source: "transcript" };
    }
    if (item["type"] === "AgentMessage" || item["type"] === "agent_message") {
        return { id, role: "assistant", blocks, timestamp, source: "transcript" };
    }
    return null;
}

function codexCompactionMarker(id: string, timestamp: number | null): NativeChatMessage {
    return {
        id,
        role: "system",
        blocks: [{ type: "text", text: "Context compacted", presentation: "compaction" }],
        timestamp,
        source: "transcript",
    };
}

function codexTurnItemBlocks(content: unknown): NativeChatBlock[] {
    if (!Array.isArray(content)) {
        return [];
    }
    const blocks: NativeChatBlock[] = [];
    for (const value of content) {
        const literal = extractString(value);
        if (literal) {
            blocks.push({ type: "text", text: literal });
            continue;
        }
        const item = asRecord(value);
        if (!item) {
            continue;
        }
        if (
            item["type"] === "text" ||
            item["type"] === "Text" ||
            item["type"] === "input_text" ||
            item["type"] === "output_text"
        ) {
            const text = extractString(item["text"]);
            if (text) {
                blocks.push({ type: "text", text });
            }
            continue;
        }
        if (item["type"] === "image" || item["type"] === "Image" || item["type"] === "input_image") {
            const url = extractString(item["image_url"]) ?? extractString(item["url"]);
            blocks.push(url ? { type: "image-ref", url } : { type: "image-ref" });
            continue;
        }
        if (item["type"] === "local_image" || item["type"] === "LocalImage") {
            const path = extractString(item["path"]);
            if (path) {
                blocks.push({ type: "image-ref", path });
            }
        }
    }
    return blocks;
}

/** Preserve raw argument shape for all consumers; callers needing structure decode it themselves. */
function codexCallInput(payload: Record<string, unknown>): unknown {
    if (payload["arguments"] !== undefined) {
        return payload["arguments"];
    }
    return payload["input"] ?? payload["action"] ?? null;
}

function codexToolResult(output: unknown, callId: string | null, failed: boolean): NativeChatBlock {
    const record = asRecord(output);
    const isError = failed || record?.["success"] === false || record?.["is_error"] === true;
    return {
        type: "tool-result",
        output: toolResultOutput(record?.["content"] ?? record?.["output"] ?? output),
        ...(callId ? { callId } : {}),
        ...(isError ? { isError: true } : {}),
    };
}

function codexSummaryText(summary: unknown): string | null {
    if (!Array.isArray(summary)) {
        return null;
    }
    const parts: string[] = [];
    for (const item of summary) {
        const text = extractString(asRecord(item)?.["text"]) ?? extractString(item);
        if (text) {
            parts.push(text);
        }
    }
    return parts.length ? parts.join("\n") : null;
}

function parseTimestamp(value: unknown): number | null {
    const parsed = timestampMs(value);
    return Number.isFinite(parsed) ? parsed : null;
}
