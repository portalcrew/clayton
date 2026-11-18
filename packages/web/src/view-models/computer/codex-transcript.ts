import { decodeCodexTranscriptLine } from "virtual:clayton-orca-history";
import { historyRecords } from "./history-records.ts";
import { historyRow, record, type TranscriptRow } from "./transcript.ts";

export function decodeCodexTranscript(text: string, pageOffset: number): readonly TranscriptRow[] {
    const rows: TranscriptRow[] = [];
    for (const { index, line, value } of historyRecords(text)) {
        const id = `${pageOffset}:${index}`;
        const payload = value["payload"];
        // Rollouts can mirror these events in response items. Keep the saved response items as before.
        if (
            value["type"] === "event_msg" &&
            record(payload) &&
            (payload["type"] === "user_message" || payload["type"] === "agent_message")
        ) {
            continue;
        }
        const input = codexHistoryInput(value);
        const message = decodeCodexTranscriptLine(input === value ? line : JSON.stringify(input), id, {
            historyImport: true,
        });
        if (message !== null) {
            rows.push(historyRow(message, id));
        }
    }
    return rows;
}

function codexHistoryInput(value: Record<string, unknown>): Record<string, unknown> {
    const payload = value["payload"];
    // Older rollouts can carry an entire replacement history in the compaction record.
    if (
        value["type"] === "compacted" ||
        (value["type"] === "response_item" && record(payload) && payload["type"] === "compaction")
    ) {
        return { type: "event_msg", payload: { type: "context_compacted" } };
    }
    // Orca's bare response decoder handles typed Codex input/output parts and pictures.
    if (
        value["type"] === "response_item" &&
        record(payload) &&
        payload["type"] === "message" &&
        Array.isArray(payload["content"])
    ) {
        return {
            ...payload,
            timestamp: value["timestamp"],
            content: payload["content"].map((part: unknown) =>
                typeof part === "string" ? { type: "text", text: part } : part,
            ),
        };
    }
    return value;
}
