import {
    beginTerminalScrollIntentBufferRebuild,
    captureTerminalStructuralScrollIntent,
    endTerminalScrollIntentBufferRebuild,
    isTerminalStructuralScrollIntentCurrent,
    markTerminalFollowOutput,
    restoreTerminalStructuralScrollIntent,
    syncTerminalScrollIntentFromViewport,
} from "virtual:clayton-orca-terminal";
import { MAX_OUTPUT_CHUNK_LENGTH, MAX_SNAPSHOT_CHUNK_LENGTH, type TerminalSize } from "@clayton/client";
import type { Terminal } from "@xterm/xterm";

/** Replaces xterm's buffer with a host snapshot without discarding the reader's position. */
export function createTerminalReplay(terminal: Terminal, onScrollbackChange: () => void) {
    let intent: ReturnType<typeof captureTerminalStructuralScrollIntent> = null;
    let generation = 0;

    const restoreViewport = (mayContinue: boolean) => {
        if (intent !== null && isTerminalStructuralScrollIntentCurrent(terminal, intent)) {
            restoreTerminalStructuralScrollIntent(terminal, intent, { restoreBy: "bottomOffset" });
            // Full chunks may have a continuation. Don't carry the old pin into live output once history is restored.
            if (mayContinue && intent.kind === "pinnedViewport" && terminal.buffer.active.baseY < intent.baseY) {
                onScrollbackChange();
                return;
            }
        }
        intent = null;
        onScrollbackChange();
    };

    return {
        reset: (size: TerminalSize, data: string) => {
            syncTerminalScrollIntentFromViewport(terminal);
            intent = captureTerminalStructuralScrollIntent(terminal);
            const revision = ++generation;
            beginTerminalScrollIntentBufferRebuild(terminal);
            terminal.reset();
            terminal.resize(size.cols, size.rows);
            terminal.write(data, () => {
                if (revision === generation) {
                    endTerminalScrollIntentBufferRebuild(terminal);
                    // A chunk may leave one UTF-16 unit unused to keep a surrogate pair together.
                    restoreViewport(data.length >= MAX_SNAPSHOT_CHUNK_LENGTH - 1);
                }
            });
        },
        write: (data: string) => {
            const revision = generation;
            terminal.write(
                data,
                intent === null
                    ? undefined
                    : () => {
                          if (revision === generation) {
                              restoreViewport(data.length >= MAX_OUTPUT_CHUNK_LENGTH - 1);
                          }
                      },
            );
        },
        followLatest: () => {
            intent = null;
            terminal.scrollToBottom();
            markTerminalFollowOutput(terminal);
            onScrollbackChange();
        },
    };
}
