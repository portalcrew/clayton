import type { ProgramState } from "@clayton/client";
import type { OpenTerminal } from "./terminal.ts";

/**
 * Why `interact` returned: the awaited text appeared, the program reported an awaited status, the program exited,
 * output went quiet, output kept changing past the settle limit, the timeout passed, or it did not wait.
 */
export type WaitOutcome =
    | "text-appeared"
    | "status-reported"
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
          /**
           * States the program reports itself in, for programs that report their status as Claude Code does, such as
           * `["idle", "blocked"]` to wait until it finished or needs an answer. After input, a report must arrive after
           * the input; without input, the current status counts.
           */
          readonly programStatus?: readonly ProgramState[];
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
    readonly statuses: readonly ProgramState[] | null;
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
    const statuses =
        waitFor?.programStatus === undefined || waitFor.programStatus.length === 0 ? null : waitFor.programStatus;
    const awaitsEvent = text !== null || exit || statuses !== null;
    const settle = waitFor?.settleMilliseconds ?? (afterInput && !awaitsEvent ? DEFAULT_SETTLE_MILLISECONDS : null);
    return !awaitsEvent && settle === null ? null : { text, settle, exit, statuses, afterInput, timeout };
}

/**
 * Resolves when the planned text shows up, when the program reports an awaited status, when the program exits, when output has been quiet for the settle time, or
 * when the timeout passes. Waiting only for quiet also ends once output has kept changing for five seconds.
 *
 * After input, the wait is for the input's effect: the text must appear more often than it did before, so a marker an
 * earlier command left on screen cannot end it. Without input, the wait is for a state: text already on screen counts.
 */
export async function waitForOutput(terminal: OpenTerminal, plan: WaitPlan): Promise<WaitOutcome> {
    const shown = async () =>
        plan.text === null ? 0 : occurrences((await terminal.read()).lines.join("\n"), plan.text);
    const before = await shown();
    const reportsBefore = terminal.programStatus().reports;
    const reported = () => {
        const { status, reports } = terminal.programStatus();
        return (
            plan.statuses?.some((state) => state === status.state) === true &&
            (!plan.afterInput || reports > reportsBefore)
        );
    };
    if (plan.text !== null && !plan.afterInput && before > 0) {
        return "text-appeared";
    }
    if (reported()) {
        return "status-reported";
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
                } else if (reported()) {
                    finish("status-reported");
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
        if (plan.text === null && !plan.exit && plan.statuses === null && plan.settle !== null) {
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
