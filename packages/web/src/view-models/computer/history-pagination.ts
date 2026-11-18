import { FILE_CHUNK_BYTES, type FileClient, type FilePage } from "@clayton/client";
import { lastDialogueId, type TranscriptRow } from "./transcript.ts";

export function previousHistoryOffset(page: FilePage, before = page.size): number {
    // A record larger than a page can align the start exactly to the end.
    return page.offset < before ? page.offset : Math.max(0, before - FILE_CHUNK_BYTES);
}

const historyWindowBytes = 1024 * 1024;

export async function readHistoryWindow(
    files: FileClient,
    decode: (text: string, offset: number) => readonly TranscriptRow[],
    path: string,
    before: number,
    signal: AbortSignal,
    stopAtDialogue = false,
) {
    const deadline = AbortSignal.timeout(25_000);
    const scanSignal = AbortSignal.any([signal, deadline]);
    const pages: (readonly TranscriptRow[])[] = [];
    const floor = Math.max(0, before - historyWindowBytes);
    let offset = before;
    let messageId: string | undefined;
    while (offset > floor && !deadline.aborted) {
        const finalChunk = offset - floor < FILE_CHUNK_BYTES;
        let chunk: { readonly offset: number; readonly start: number; readonly bytes: Uint8Array };
        try {
            if (finalChunk) {
                // Use a range for the remainder to keep the backward window within its byte budget.
                const page = await files.readRange(path, Math.max(0, floor - 1), scanSignal);
                const bytes = page.bytes.subarray(0, Math.max(0, offset - page.offset));
                const start = page.offset === 0 ? 0 : bytes.indexOf(10) + 1;
                const aligned = page.offset === 0 || start > 0;
                chunk = {
                    offset: aligned ? page.offset + start : floor,
                    start: page.offset + start,
                    bytes: aligned ? bytes.subarray(start) : bytes.subarray(0, 0),
                };
            } else {
                const page = await files.readTail(path, offset, true, scanSignal);
                chunk = { offset: previousHistoryOffset(page, offset), start: page.offset, bytes: page.bytes };
            }
        } catch (error) {
            if (!deadline.aborted || signal.aborted) {
                throw error;
            }
            break;
        }
        signal.throwIfAborted();
        offset = chunk.offset;
        const rows = decode(new TextDecoder().decode(chunk.bytes), chunk.start);
        pages.push(rows);
        messageId ??= lastDialogueId(rows);
        if (finalChunk || (stopAtDialogue && messageId !== undefined)) {
            break;
        }
    }
    return { offset, rows: pages.reverse().flat(), messageId };
}
