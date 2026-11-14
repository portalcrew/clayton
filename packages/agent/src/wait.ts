import type { OpenTerminal } from "./terminal.ts";

/** Why `interact` returned: what it waited for happened, it timed out, or it did not wait. */
export type WaitOutcome = "text-appeared" | "output-settled" | "timed-out" | "not-waited";

/**
 * Resolves when `text` is on screen, when output has been quiet for `settle` milliseconds or the program exited, or
 * when the timeout passes. Only output after the call counts, so text already on screen does not end it early.
 */
export function waitForOutput(
    terminal: OpenTerminal,
    wait: { readonly text: string | undefined; readonly settle: number | null; readonly timeout: number },
): Promise<WaitOutcome> {
    return new Promise((resolve) => {
        let settleTimer: ReturnType<typeof setTimeout> | null = null;
        const restartSettle = () => {
            if (wait.settle === null) {
                return;
            }
            if (settleTimer !== null) {
                clearTimeout(settleTimer);
            }
            settleTimer = setTimeout(() => finish("output-settled"), wait.settle);
        };
        const stop = terminal.onChange(() => {
            void terminal.read().then((screen) => {
                if (wait.text !== undefined && screen.lines.join("\n").includes(wait.text)) {
                    finish("text-appeared");
                } else if (terminal.exitCode() !== null) {
                    finish("output-settled");
                } else {
                    restartSettle();
                }
            });
        });
        const deadline = setTimeout(() => finish("timed-out"), wait.timeout);
        let finished = false;
        function finish(outcome: WaitOutcome) {
            if (finished) {
                return;
            }
            finished = true;
            stop();
            clearTimeout(deadline);
            if (settleTimer !== null) {
                clearTimeout(settleTimer);
            }
            resolve(outcome);
        }
        restartSettle();
    });
}
