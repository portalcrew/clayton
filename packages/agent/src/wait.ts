import type { OpenTerminal } from "./terminal.ts";

/**
 * Why `interact` returned: the awaited text appeared, output went quiet (or the program exited), output kept changing
 * past the settle limit, the timeout passed, or it did not wait.
 */
export type WaitOutcome = "text-appeared" | "output-settled" | "output-continuing" | "timed-out" | "not-waited";

/**
 * A program that redraws without pause, such as a spinner or `top`, never goes quiet. Waiting for quiet stops after
 * this long and reports `output-continuing` instead of using up the whole timeout.
 */
const CONTINUING_LIMIT_MILLISECONDS = 5_000;

/**
 * Resolves when `text` shows up, when output has been quiet for `settle` milliseconds or the program exited, or when
 * the timeout passes. Waiting only for quiet also ends once output has kept changing for five seconds.
 *
 * After input, the wait is for the input's effect: `text` must appear more often than it did before, so a marker an
 * earlier command left on screen cannot end it. Without input, the wait is for a state: text already on screen counts.
 */
export async function waitForOutput(
    terminal: OpenTerminal,
    wait: {
        readonly text: string | undefined;
        readonly settle: number | null;
        readonly timeout: number;
        readonly afterInput: boolean;
    },
): Promise<WaitOutcome> {
    const shown = async () => {
        const screen = (await terminal.read()).lines.join("\n");
        return wait.text === undefined ? 0 : occurrences(screen, wait.text);
    };
    const before = await shown();
    if (wait.text !== undefined && !wait.afterInput && before > 0) {
        return "text-appeared";
    }
    const baseline = wait.afterInput ? before : 0;
    return await new Promise((resolve) => {
        const timers = new Set<ReturnType<typeof setTimeout>>();
        const after = (milliseconds: number, outcome: WaitOutcome) => {
            const timer = setTimeout(() => finish(outcome), milliseconds);
            timers.add(timer);
            return timer;
        };
        let settleTimer: ReturnType<typeof setTimeout> | null = null;
        const restartSettle = () => {
            if (wait.settle === null) {
                return;
            }
            if (settleTimer !== null) {
                clearTimeout(settleTimer);
                timers.delete(settleTimer);
            }
            settleTimer = after(wait.settle, "output-settled");
        };
        const stop = terminal.onChange(() => {
            void shown().then((count) => {
                if (wait.text !== undefined && count > baseline) {
                    finish("text-appeared");
                } else if (terminal.exitCode() !== null) {
                    finish("output-settled");
                } else {
                    restartSettle();
                }
            });
        });
        let finished = false;
        function finish(outcome: WaitOutcome) {
            if (finished) {
                return;
            }
            finished = true;
            stop();
            for (const timer of timers) {
                clearTimeout(timer);
            }
            resolve(outcome);
        }
        after(wait.timeout, "timed-out");
        if (wait.text === undefined && wait.settle !== null) {
            after(Math.min(CONTINUING_LIMIT_MILLISECONDS, wait.timeout), "output-continuing");
        }
        restartSettle();
    });
}

function occurrences(haystack: string, needle: string): number {
    let count = 0;
    for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
        count += 1;
    }
    return count;
}
