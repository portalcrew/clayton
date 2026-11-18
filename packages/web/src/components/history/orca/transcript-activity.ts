import { buildNativeChatTranscriptSlots, type NativeChatSavedSlot } from "virtual:clayton-orca-markdown";
import type { NativeChatBlock, NativeChatMessage } from "../../../view-models/computer/orca/transcript-record.ts";
import type { TranscriptRow } from "../../../view-models/computer/transcript.ts";
import {
    type SavedToolPairing,
    savedToolBlocks,
    savedToolResult,
    type TranscriptTurn,
    turnFileChanges,
} from "./transcript-turns.ts";

export interface SavedSection {
    readonly row: TranscriptRow;
    readonly slot: NativeChatSavedSlot;
}

function orcaMessage(row: TranscriptRow, tools: SavedToolPairing): NativeChatMessage {
    const blocks = row.blocks.flatMap<NativeChatBlock>((block) => {
        switch (block.kind) {
            case "tool":
                return savedToolBlocks(block, tools);
            case "result":
                return [savedToolResult(block)];
            case "attachment":
                return [block.image ?? { type: "text", text: block.label }];
            case "unknown":
                return [{ type: "text", text: block.label }];
            default:
                return [{ type: "text", text: block.text }];
        }
    });
    const role = row.blocks.every(({ kind }) => kind === "reasoning") ? "reasoning" : row.role;
    return { id: row.id, blocks, role, timestamp: null, source: "transcript" };
}

export function savedActivity(turn: TranscriptTurn, tools: SavedToolPairing): readonly SavedSection[] {
    const rows = new Map(
        turn.rows.map((row) => {
            const blocks = row.blocks.filter((block) => block.kind !== "result" || !tools.pairedResults.has(block));
            return [row.id, { ...row, blocks }];
        }),
    );
    const messages = Array.from(rows.values(), (row) => orcaMessage(row, tools));
    const diff = turnFileChanges(turn, tools);
    const turnKey = turn.hasPrompt || diff !== undefined ? turn.id : undefined;
    const slots = buildNativeChatTranscriptSlots({
        messages,
        turnKeys: messages.map(() => turnKey),
        liveTurnKey: undefined,
        receipts: new Map<never, never>(),
        turnStatuses: { active: null, completedByTurn: {} },
        turnDiffs: diff === undefined ? new Map() : new Map([[turn.id, diff]]),
        expandedTurnKeys: new Set<never>(),
        isWorking: false,
        lifecycleWorking: false,
    });

    return slots.flatMap<SavedSection>((slot) => {
        if (slot.kind !== "message" || (!slot.drawsMessage && slot.turnDiff === undefined)) {
            return [];
        }
        const row = rows.get(slot.message.id);
        if (row === undefined) {
            return [];
        }
        return [{ row, slot }];
    });
}
