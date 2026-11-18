import { nativeChatRowTurnKeys } from "virtual:clayton-orca-history";
import { nativeChatTurnDiffs, normalizeToolInput, pairNativeChatToolResults } from "virtual:clayton-orca-markdown";
import type {
    NativeChatBlock,
    NativeChatMessage,
    NativeChatToolCallBlock,
    NativeChatToolResultBlock,
} from "../../../view-models/computer/orca/transcript-record.ts";
import type { TranscriptBlock, TranscriptRow } from "../../../view-models/computer/transcript.ts";

export interface TranscriptTurn {
    readonly id: string;
    readonly hasPrompt: boolean;
    readonly rows: TranscriptRow[];
}

// Orca's positional fallback assigns each row to the preceding user message. Only saved dialogue opens a turn.
export function transcriptTurns(rows: readonly TranscriptRow[]): readonly TranscriptTurn[] {
    const keys = nativeChatRowTurnKeys(
        rows,
        null,
        (row) => row.role === "user" && row.blocks.some(({ kind }) => kind === "text" || kind === "attachment"),
    );
    const turns: TranscriptTurn[] = [];
    let previousKey: string | undefined;
    for (const [index, row] of rows.entries()) {
        const key = keys[index];
        const previous = turns.at(-1);
        if (previous === undefined || previousKey !== key) {
            turns.push({ id: key ?? row.id, hasPrompt: key !== undefined, rows: [row] });
            previousKey = key;
        } else {
            previous.rows.push(row);
        }
    }
    return turns;
}

type SavedCall = Extract<TranscriptBlock, { readonly kind: "tool" }>;
type SavedResult = Extract<TranscriptBlock, { readonly kind: "result" }>;

export interface SavedToolPairing {
    readonly resultByCall: ReadonlyMap<SavedCall, NativeChatToolResultBlock>;
    readonly pairedResults: ReadonlySet<SavedResult>;
}

function savedToolCall(block: SavedCall): NativeChatToolCallBlock {
    return {
        type: "tool-call",
        callId: block.callId ?? undefined,
        name: block.name,
        input: normalizeToolInput(block.input),
    };
}

export function savedToolResult(block: SavedResult): NativeChatToolResultBlock {
    return { type: "tool-result", callId: block.callId ?? undefined, isError: block.failed, output: block.text };
}

type SavedToolEntry =
    | { readonly kind: "call"; readonly source: SavedCall; readonly block: NativeChatToolCallBlock }
    | { readonly kind: "result"; readonly source: SavedResult; readonly block: NativeChatToolResultBlock };

export function pairSavedTurn(rows: readonly TranscriptRow[]): SavedToolPairing {
    const tools = rows.flatMap(({ blocks }) =>
        blocks.flatMap<SavedToolEntry>((source) => {
            switch (source.kind) {
                case "tool":
                    return [{ kind: "call", source, block: savedToolCall(source) }];
                case "result":
                    return [{ kind: "result", source, block: savedToolResult(source) }];
                default:
                    return [];
            }
        }),
    );
    const pairs = pairNativeChatToolResults(tools.map(({ block }) => block));
    const resultByCall = new Map<SavedCall, NativeChatToolResultBlock>();
    const pairedResults = new Set<SavedResult>();
    for (const entry of tools) {
        if (entry.kind === "call") {
            const result = pairs.resultByCall.get(entry.block);
            if (result !== undefined) {
                resultByCall.set(entry.source, result);
            }
        } else if (pairs.pairedResults.has(entry.block)) {
            pairedResults.add(entry.source);
        }
    }
    return { resultByCall, pairedResults };
}

export function savedToolBlocks(block: SavedCall, tools: SavedToolPairing): readonly NativeChatBlock[] {
    const call = savedToolCall(block);
    const result = tools.resultByCall.get(block);
    return result === undefined ? [call] : [call, result];
}

export function turnFileChanges(turn: TranscriptTurn, tools: SavedToolPairing) {
    const messages: NativeChatMessage[] = [];
    for (const row of turn.rows) {
        const blocks: NativeChatBlock[] = [];
        for (const block of row.blocks) {
            if (block.kind === "tool") {
                const pair = savedToolBlocks(block, tools);
                if (pair.length > 1) {
                    blocks.push(...pair);
                }
            }
        }
        if (blocks.length > 0) {
            messages.push({ id: row.id, role: row.role, blocks, timestamp: null, source: "transcript" });
        }
    }
    return nativeChatTurnDiffs(
        messages,
        messages.map(() => turn.id),
    ).get(turn.id);
}
