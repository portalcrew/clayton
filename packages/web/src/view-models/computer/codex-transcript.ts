import { historyRecords } from "./history-records.ts";
import { decodeCodexTranscriptRecord } from "./orca/transcript-line-decoders-codex.ts";
import { historyRow, record, type TranscriptRow } from "./transcript.ts";

export function decodeCodexTranscript(text: string, pageOffset: number): readonly TranscriptRow[] {
    const rows: TranscriptRow[] = [];
    for (const { index, value } of historyRecords(text)) {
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
        // Older rollouts use a top-level compaction record, sometimes with a large replacement history.
        const input =
            value["type"] === "compacted" ||
            (value["type"] === "response_item" && record(payload) && payload["type"] === "compaction")
                ? { type: "event_msg", payload: { type: "context_compacted" } }
                : value;
        const message = decodeCodexTranscriptRecord(input, id, { historyImport: true });
        if (message !== null) {
            rows.push(historyRow(message, id));
        }
    }
    return rows;
}
