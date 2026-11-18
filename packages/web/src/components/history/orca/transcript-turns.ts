import type { TranscriptRow } from "../../../view-models/computer/transcript.ts";
import { nativeChatRowTurnKeys } from "./native-chat-row-turn-keys.ts";
import { normalizeToolInput } from "./tool-input.ts";
import { diffFromToolCall, type NativeChatDiffLine } from "./transcript-diff.ts";

interface TranscriptTurn {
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

function declaredPath(input: unknown): string | null {
    if (typeof input !== "object" || input === null) {
        return null;
    }
    const path: unknown =
        Reflect.get(input, "file_path") ?? Reflect.get(input, "filePath") ?? Reflect.get(input, "path");
    return typeof path === "string" && path.trim() !== "" ? path : null;
}

function diffTarget(header: string, previous: string | null): string | null {
    if (header.startsWith("diff --git ")) {
        return null;
    }
    if (header.startsWith("--- ") || header.startsWith("+++ ")) {
        const path = header.slice(4).split("\t")[0] ?? "";
        return path === "/dev/null" ? previous : path.replace(/^[ab]\//u, "");
    }
    const patch = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/u.exec(header);
    return patch?.[1] ?? previous;
}

interface ChangedFile {
    readonly path: string;
    readonly lines: readonly NativeChatDiffLine[];
    readonly added: number;
    readonly removed: number;
}

// File ownership and counts follow Orca's turn-diff rollup, using only concrete changes from the saved file.
export function turnFileChanges(
    rows: readonly TranscriptRow[],
    results: ReadonlyMap<string, readonly { readonly failed: boolean }[]>,
): readonly ChangedFile[] {
    const files = new Map<string, NativeChatDiffLine[]>();
    for (const { blocks } of rows) {
        for (const block of blocks) {
            if (block.kind !== "tool" || block.callId === null) {
                continue;
            }
            const replies = results.get(block.callId);
            if (replies === undefined || replies.length === 0 || replies.some(({ failed }) => failed)) {
                continue;
            }
            const input = normalizeToolInput(block.input);
            const diff = diffFromToolCall(block.name, input);
            if (diff === null) {
                continue;
            }
            let path = declaredPath(input);
            for (const line of diff) {
                if (line.kind === "meta") {
                    path = diffTarget(line.text, path);
                }
                if (path === null || path === "") {
                    continue;
                }
                const lines = files.get(path);
                if (lines === undefined) {
                    files.set(path, [line]);
                } else {
                    lines.push(line);
                }
            }
        }
    }
    return [...files].flatMap(([path, lines]) => {
        const added = lines.filter(({ kind }) => kind === "add").length;
        const removed = lines.filter(({ kind }) => kind === "del").length;
        return added + removed === 0 ? [] : [{ path, lines, added, removed }];
    });
}
