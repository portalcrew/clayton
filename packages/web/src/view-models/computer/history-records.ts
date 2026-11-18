import { decodeGrokTranscriptLine, decodeOmpTranscriptLine } from "virtual:clayton-orca-history";
import { type NativeChatMessage, record } from "./orca/transcript-record.ts";

export type DecodeRecord = (record: Record<string, unknown>, id: string) => NativeChatMessage | null;

export function* historyRecords(text: string) {
    for (const [index, line] of text.split("\n").entries()) {
        let value: unknown;
        try {
            value = JSON.parse(line);
        } catch {
            continue;
        }
        if (record(value)) {
            yield { index, line, value };
        }
    }
}

export function firstOrcaPrompt(records: readonly Record<string, unknown>[], decoder: DecodeRecord): string | null {
    for (const record of records) {
        const message = decoder(record, "");
        if (message?.role === "user") {
            const text = message.blocks.find((block) => block.type === "text")?.text;
            if (text !== undefined) {
                return text;
            }
        }
    }
    return null;
}

export const decodeGrokTranscriptRecord: DecodeRecord = (record, id) =>
    decodeGrokTranscriptLine(JSON.stringify(record), id);

export const decodeOmpTranscriptRecord: DecodeRecord = (record, id) =>
    decodeOmpTranscriptLine(JSON.stringify(record), id);
