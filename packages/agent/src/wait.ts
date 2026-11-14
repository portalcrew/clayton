import type { OpenTerminal } from "./terminal.ts";

/**
 * Why `interact` returned: the awaited text appeared, the program exited, output went quiet, output kept changing
 * past the settle limit, the timeout passed, or it did not wait.
 */
export type WaitOutcome =
    | "text-appeared"
    | "program-exited"
    | "output-settled"
    | "output-continuing"
    | "timed-out"
    | "not-waited";

/** What `interact` may wait for after its input. */
export type WaitFor =
    | {
          /** Text to see on screen: after input, a new occurrence; without input, also one already there. */
          readonly text?: string;
          /** How long output must stay quiet. Defaults to one second when there is input and nothing else to wait for. */
          readonly settleMilliseconds?: number;
          /** Wait until the shared program exits. */
          readonly exit?: boolean;
      }
    | "nothing";

const DEFAULT_SETTLE_MILLISECONDS = 1_000;

/**
 * A program that redraws without pause, such as a spinner or `top`, never goes quiet. Waiting only for quiet stops
 * after this long and reports `output-continuing` instead of using up the whole timeout.
 */
const CONTINUING_LIMIT_MILLISECONDS = 5_000;

/** The wait an `interact` call performs, resolved from its options. */
interface WaitPlan {
    readonly text: string | null;
    readonly settle: number | null;
    readonly exit: boolean;
    readonly afterInput: boolean;
    readonly timeout: number;
}

/** Resolves the options into a wait, or null when the call should return without waiting. */
export function planWait(waitFor: WaitFor | undefined, afterInput: boolean, timeout: number): WaitPlan | null {
    if (waitFor === "nothing") {
        return null;
    }
    const text = waitFor?.text ?? null;
    const exit = waitFor?.exit === true;
    const settle =
        waitFor?.settleMilliseconds ?? (afterInput && text === null && !exit ? DEFAULT_SETTLE_MILLISECONDS : null);
    return text === null && settle === null && !exit ? null : { text, settle, exit, afterInput, timeout };
}

/**
 * Resolves when the planned text shows up, when the program exits, when output has been quiet for the settle time, or
 * when the timeout passes. Waiting only for quiet also ends once output has kept changing for five seconds.
 *
 * After input, the wait is for the input's effect: the text must appear more often than it did before, so a marker an
 * earlier command left on screen cannot end it. Without input, the wait is for a state: text already on screen counts.
 */
export async function waitForOutput(terminal: OpenTerminal, plan: WaitPlan): Promise<WaitOutcome> {
    const shown = async () =>
        plan.text === null ? 0 : occurrences((await terminal.read()).lines.join("\n"), plan.text);
    const before = await shown();
    if (plan.text !== null && !plan.afterInput && before > 0) {
        return "text-appeared";
    }
    if (terminal.exitCode() !== null) {
        return "program-exited";
    }
    const baseline = plan.afterInput ? before : 0;
    return await new Promise((resolve) => {
        const timers = new Set<ReturnType<typeof setTimeout>>();
        const after = (milliseconds: number, outcome: WaitOutcome) => {
            const timer = setTimeout(() => finish(outcome), milliseconds);
            timers.add(timer);
            return timer;
        };
        let settleTimer: ReturnType<typeof setTimeout> | null = null;
        const restartSettle = () => {
            if (plan.settle === null) {
                return;
            }
            if (settleTimer !== null) {
                clearTimeout(settleTimer);
                timers.delete(settleTimer);
            }
            settleTimer = after(plan.settle, "output-settled");
        };
        const stop = terminal.onChange(() => {
            void shown().then((count) => {
                if (plan.text !== null && count > baseline) {
                    finish("text-appeared");
                } else if (terminal.exitCode() !== null) {
                    finish("program-exited");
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
        after(plan.timeout, "timed-out");
        if (plan.text === null && !plan.exit && plan.settle !== null) {
            after(Math.min(CONTINUING_LIMIT_MILLISECONDS, plan.timeout), "output-continuing");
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
