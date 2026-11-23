import { ClaytonCancellationError, type ProgramState } from "@clayton/client";
import type { OpenTerminal, TerminalScreen } from "./terminal.ts";

/**
 * Why `interact` returned: your condition held, the awaited text appeared, the program reported an awaited status, the
 * program exited, output went quiet, output kept changing past the settle limit, the timeout passed, or it did not
 * wait.
 */
export type WaitOutcome =
    | "condition-met"
    | "text-appeared"
    | "status-reported"
    | "program-exited"
    | "output-settled"
    | "output-continuing"
    | "timed-out"
    | "not-waited";

/** How a wait ended, and which awaited text appeared when one did. */
export interface WaitResult {
    readonly outcome: WaitOutcome;
    readonly matchedText: string | null;
}

/** What `interact` may wait for after its input. */
export type WaitFor =
    | {
          /**
           * Text to see on screen: after input, a new occurrence; without input, also one already there. A list waits
           * for whichever appears first, such as a program's done line or its permission prompt; `matchedText` in the
           * result says which.
           */
          readonly text?: string | readonly string[];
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
          /**
           * Your own condition on the screen, checked now and after every change, such as a program's busy line having
           * gone: `(screen) => !screen.lines.some((line) => /esc to interrupt/.test(line))`. Ends with `condition-met`.
           */
          readonly until?: (screen: TerminalScreen) => boolean;
          /**
           * How long `until` must keep holding before the wait ends, restarting whenever it stops holding. A program
           * between two steps can look done for a moment, such as its busy line vanishing; `3000` rides that out.
           */
          readonly holdMilliseconds?: number;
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
    readonly texts: readonly string[];
    readonly settle: number | null;
    readonly exit: boolean;
    readonly statuses: readonly ProgramState[] | null;
    readonly until: ((screen: TerminalScreen) => boolean) | null;
    readonly hold: number;
    readonly afterInput: boolean;
    readonly timeout: number;
}

/** Resolves the options into a wait, or null when the call should return without waiting. */
export function planWait(waitFor: WaitFor | undefined, afterInput: boolean, timeout: number): WaitPlan | null {
    if (waitFor === "nothing") {
        return null;
    }
    const texts =
        typeof waitFor?.text === "string" ? [waitFor.text] : [...(waitFor?.text ?? [])].filter((t) => t !== "");
    const exit = waitFor?.exit === true;
    const statuses =
        waitFor?.programStatus === undefined || waitFor.programStatus.length === 0 ? null : waitFor.programStatus;
    const until = waitFor?.until ?? null;
    const awaitsEvent = texts.length > 0 || exit || statuses !== null || until !== null;
    const settle = waitFor?.settleMilliseconds ?? (afterInput && !awaitsEvent ? DEFAULT_SETTLE_MILLISECONDS : null);
    return !awaitsEvent && settle === null
        ? null
        : {
              texts,
              settle,
              exit,
              statuses,
              until,
              hold: Math.max(waitFor?.holdMilliseconds ?? 0, 0),
              afterInput,
              timeout,
          };
}

/**
 * Resolves when the planned text shows up, when the program reports an awaited status, when the program exits, when output has been quiet for the settle time, or
 * when the timeout passes. Waiting only for quiet also ends once output has kept changing for five seconds.
 *
 * After input, the wait is for the input's effect: the text must appear more often than it did before, so a marker an
 * earlier command left on screen cannot end it. Without input, the wait is for a state: text already on screen counts.
 */
/**
 * How one attempt at a wait ended: with a result, or because the connection ended first, keeping the text counts the
 * wait started from so a wait resumed on a new connection still asks for new occurrences.
 */
export type WaitAttempt =
    | { readonly kind: "finished"; readonly result: WaitResult }
    | { readonly kind: "connection-ended"; readonly ended: string; readonly baseline: readonly number[] };

export async function waitForOutput(
    terminal: OpenTerminal,
    plan: WaitPlan,
    resumedBaseline?: readonly number[],
    signal?: AbortSignal,
): Promise<WaitAttempt> {
    throwIfCancelled(signal);
    const shown = async () => {
        const screen = await terminal.read();
        const joined = screen.lines.join("\n");
        return { counts: plan.texts.map((text) => occurrences(joined, text)), met: plan.until?.(screen) === true };
    };
    const initial = await shown();
    const before = resumedBaseline ?? initial.counts;
    const done = (outcome: WaitOutcome, matchedText: string | null = null): WaitAttempt => ({
        kind: "finished",
        result: { outcome, matchedText },
    });
    // A program that exits ends its shared terminal, and with it the connection: that is the exit, not a drop.
    const connectionEnded = (): WaitAttempt | null => {
        const ended = terminal.ended();
        if (ended === null) {
            return null;
        }
        return terminal.exitCode() === null
            ? { kind: "connection-ended", ended, baseline: before }
            : done("program-exited");
    };
    const endedAtStart = connectionEnded();
    if (endedAtStart !== null) {
        return endedAtStart;
    }
    const reportsBefore = terminal.programStatus().reports;
    const reported = () => {
        const { status, reports } = terminal.programStatus();
        return (
            plan.statuses?.some((state) => state === status.state) === true &&
            (!plan.afterInput || reports > reportsBefore)
        );
    };
    // After input, a text counts once it appears more often than before; without input, once it appears at all.
    const appeared = (counts: readonly number[]) =>
        plan.texts.find((_text, index) => (counts[index] ?? 0) > (plan.afterInput ? (before[index] ?? 0) : 0)) ?? null;
    if (initial.met && plan.hold === 0) {
        return done("condition-met");
    }
    const already = appeared(before);
    if (already !== null) {
        return done("text-appeared", already);
    }
    if (reported()) {
        return done("status-reported");
    }
    if (terminal.exitCode() !== null) {
        return done("program-exited");
    }
    throwIfCancelled(signal);
    return await new Promise<WaitAttempt>((resolve, reject) => {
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
        let holdTimer: ReturnType<typeof setTimeout> | null = null;
        const holding = (met: boolean) => {
            if (!met && holdTimer !== null) {
                clearTimeout(holdTimer);
                timers.delete(holdTimer);
                holdTimer = null;
            } else if (met && holdTimer === null) {
                holdTimer = after(plan.hold, "condition-met");
            }
        };
        const stop = terminal.onChange(() => {
            // The connection announces its end as a change; the screen it left is stale, so stop waiting on it.
            const ended = connectionEnded();
            if (ended !== null) {
                end(ended);
                return;
            }
            void shown().then(({ counts, met }) => {
                const matched = appeared(counts);
                if (plan.until !== null && plan.hold > 0) {
                    holding(met);
                }
                if (met && plan.hold === 0) {
                    finish("condition-met");
                } else if (matched !== null) {
                    finish("text-appeared", matched);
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
        function release() {
            finished = true;
            stop();
            signal?.removeEventListener("abort", cancel);
            for (const timer of timers) {
                clearTimeout(timer);
            }
        }
        function end(attempt: WaitAttempt) {
            if (finished) {
                return;
            }
            release();
            resolve(attempt);
        }
        function cancel() {
            if (finished) {
                return;
            }
            release();
            reject(new ClaytonCancellationError({ cause: signal?.reason }));
        }
        signal?.addEventListener("abort", cancel, { once: true });
        function finish(outcome: WaitOutcome, matchedText: string | null = null) {
            end(done(outcome, matchedText));
        }
        after(plan.timeout, "timed-out");
        if (
            plan.texts.length === 0 &&
            plan.until === null &&
            !plan.exit &&
            plan.statuses === null &&
            plan.settle !== null
        ) {
            after(Math.min(CONTINUING_LIMIT_MILLISECONDS, plan.timeout), "output-continuing");
        }
        restartSettle();
        if (plan.hold > 0) {
            holding(initial.met);
        }
    });
}

function occurrences(haystack: string, needle: string): number {
    let count = 0;
    for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
        count += 1;
    }
    return count;
}

/** Cancellation is an outcome the caller asked for, not a failure: report it as such. */
export function throwIfCancelled(signal: AbortSignal | undefined): void {
    if (signal?.aborted === true) {
        throw new ClaytonCancellationError({ cause: signal.reason });
    }
}
