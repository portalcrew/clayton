import { historyRecords } from "./history-records.ts";
import type { ReadHistoryMetadata } from "./history-session.ts";
import { type DecodedSessionBlock, decodeSessionMessage } from "./orca/session-decoded-message.ts";
import type { VaultRecordReader } from "./orca/vault-records.ts";
import type { TranscriptBlock, TranscriptRow } from "./transcript.ts";

function historyBlock(block: DecodedSessionBlock): TranscriptBlock {
    switch (block.kind) {
        case "text":
        case "reasoning":
            return block;
        case "tool_call":
            return { kind: "tool", callId: null, name: block.name ?? "Tool", input: block.argument };
        case "tool_result":
            return { kind: "result", callId: null, failed: false, text: [...block.textParts].join("\n") };
    }
}

export function vaultHistory(read: VaultRecordReader) {
    const decode = (text: string, offset: number): readonly TranscriptRow[] => {
        const rows: TranscriptRow[] = [];
        for (const { index, value } of historyRecords(text)) {
            const { message } = read(value);
            if (message === undefined) {
                continue;
            }
            const decoded = decodeSessionMessage(message.role, message.content, null);
            if (decoded.blocks.length > 0) {
                rows.push({ id: `${offset}:${index}`, role: decoded.role, blocks: decoded.blocks.map(historyBlock) });
            }
        }
        return rows;
    };
    const metadata: ReadHistoryMetadata = (records, entry) => {
        let project: string | null = null;
        let title: string | null = null;
        let prompt: string | null = null;
        for (const value of records) {
            const parsed = read(value);
            project = parsed.project ?? project;
            title = parsed.title ?? title;
            if (prompt === null && parsed.message?.role === "user") {
                const decoded = decodeSessionMessage("user", parsed.message.content, null, { includeTools: false });
                const first = decoded.blocks.find((block) => block.kind === "text");
                prompt = first?.kind === "text" ? first.text : null;
            }
        }
        return { project: project ?? entry.path.split(/[\\/]/u).at(-2) ?? null, title: title ?? prompt };
    };
    return { decode, metadata };
}
