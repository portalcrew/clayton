import { record, type TranscriptBlock, type TranscriptRow, textValue } from "./transcript.ts";

function textBlocks(content: unknown): TranscriptBlock[] {
    const items: readonly unknown[] = Array.isArray(content) ? content : [content];
    return items.flatMap((item): TranscriptBlock[] => {
        const text = textValue(record(item) ? item["text"] : item);
        if (text !== null) {
            return [{ kind: "text", text }];
        }
        if (record(item) && (item["type"] === "input_image" || item["type"] === "image")) {
            return [{ kind: "attachment", label: "Image attachment" }];
        }
        return [];
    });
}

function argumentsValue(value: unknown): unknown {
    if (typeof value !== "string") {
        return value;
    }
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
}

// Maps Codex rollout records using Orca's transcript decoder as a reference.
function response(item: Record<string, unknown>, id: string): TranscriptRow | null {
    switch (item["type"]) {
        case "message": {
            const role = item["role"];
            if (role !== "user" && role !== "assistant") {
                return null;
            }
            const blocks = textBlocks(item["content"]).filter(
                (block) =>
                    role !== "user" ||
                    block.kind !== "text" ||
                    !block.text.trimStart().toLowerCase().startsWith("<skill>"),
            );
            return blocks.length ? { id, role, blocks } : null;
        }
        case "reasoning": {
            const summary = textBlocks(item["summary"]).flatMap((block) => (block.kind === "text" ? [block.text] : []));
            const text = textValue(item["text"]) ?? textValue(summary.join("\n"));
            return text === null ? null : { id, role: "assistant", blocks: [{ kind: "reasoning", text }] };
        }
        case "function_call":
        case "custom_tool_call":
        case "local_shell_call":
            return {
                id,
                role: "assistant",
                blocks: [
                    {
                        kind: "tool",
                        callId: textValue(item["call_id"]),
                        name: textValue(item["name"]) ?? (item["type"] === "local_shell_call" ? "Shell" : "Tool"),
                        input: argumentsValue(item["arguments"] ?? item["input"] ?? item["action"]),
                    },
                ],
            };
        case "function_call_output":
        case "custom_tool_call_output": {
            const output = item["output"];
            const raw = record(output) ? (output["content"] ?? output) : output;
            const text = textValue(raw) ?? JSON.stringify(raw, null, 2) ?? "";
            return {
                id,
                role: "system",
                blocks: [
                    {
                        kind: "result",
                        text,
                        callId: textValue(item["call_id"]),
                        failed: item["is_error"] === true || (record(output) && output["success"] === false),
                    },
                ],
            };
        }
        case "compaction":
            return { id, role: "system", blocks: [{ kind: "summary", text: "Conversation compacted." }] };
        default:
            return {
                id,
                role: "system",
                blocks: [{ kind: "unknown", label: textValue(item["type"])?.slice(0, 80) ?? "Unknown entry" }],
            };
    }
}

export function decodeCodexTranscript(text: string, pageOffset: number): readonly TranscriptRow[] {
    const rows: TranscriptRow[] = [];
    for (const [index, line] of text.split("\n").entries()) {
        let value: unknown;
        try {
            value = JSON.parse(line);
        } catch {
            continue;
        }
        if (!record(value)) {
            continue;
        }
        const id = `${pageOffset.toString()}:${index.toString()}`;
        const type = value["type"];
        const payload = value["payload"];
        if (type === "response_item" && record(payload)) {
            const row = response(payload, id);
            if (row !== null) {
                rows.push(row);
            }
        } else if (
            type === "compacted" ||
            (type === "event_msg" && record(payload) && payload["type"] === "context_compacted")
        ) {
            rows.push({ id, role: "system", blocks: [{ kind: "summary", text: "Conversation compacted." }] });
        } else if (type === "event_msg" && record(payload) && payload["type"] === "turn_aborted") {
            rows.push({ id, role: "system", blocks: [{ kind: "unknown", label: "Turn interrupted" }] });
        }
    }
    return rows;
}
