import { ClaytonError, type ProgramStatus } from "@clayton/client";
import { type Key, keyInputs } from "./keys.ts";
import type { OpenTerminal, TerminalScreen } from "./terminal.ts";
import { planWait, throwIfCancelled, type WaitFor, type WaitOutcome, type WaitResult, waitForOutput } from "./wait.ts";

export const DEFAULT_TIMEOUT_MILLISECONDS = 30_000;
const MAX_TIMEOUT_MILLISECONDS = 600_000;
/** The helper keeps as many lines above the screen as the host does. */
const MAX_HISTORY_LINES = 1_000;
/**
 * Programs such as coding agents take bytes that arrive together as a paste: Enter typed with the text inserts a line
 * instead of submitting, and two Ctrl-C become text. Text and each key are therefore sent this far apart.
 */
const KEYSTROKE_GAP_MILLISECONDS = 100;

/** What one interaction types, waits for and reads. */
export interface InteractOptions {
    readonly text?: string;
    readonly keys?: readonly Key[];
    readonly waitFor?: WaitFor;
    /**
     * How many lines that scrolled off the top of the screen to return in `screen.history`, at most 1000: for output
     * longer than one screen. A full-screen program on the alternate screen, such as vim or top, has none.
     */
    readonly history?: number;
    /** How long to wait for output: 30 seconds by default, at most 600. */
    readonly timeoutMilliseconds?: number;
    /** Aborting it ends the call at once with `operation_cancelled`. Input already sent stays sent. */
    readonly signal?: AbortSignal;
}

export interface InteractResult {
    readonly screen: TerminalScreen;
    readonly waited: WaitOutcome;
    /** Which of the awaited texts appeared, when `waited` is `text-appeared`; otherwise null. */
    readonly matchedText: string | null;
    /** The shared program's exit code once it has exited, otherwise null. */
    readonly exitCode: number | null;
    /**
     * What the program last reported about itself, for programs that report their status as Claude Code does:
     * `blocked` with kind `permission` means it waits for a person to allow something. `none` when it reports nothing.
     */
    readonly programStatus: ProgramStatus;
    /**
     * The command line the terminal was shared with, such as a shell or `claude`. When that program exits, the shared
     * terminal ends and nobody can start it again remotely. Null from a host that does not say.
     */
    readonly sharedProgram: string | null;
}

export function timeoutOf(options: { readonly timeoutMilliseconds?: number }): number {
    return Math.min(options.timeoutMilliseconds ?? DEFAULT_TIMEOUT_MILLISECONDS, MAX_TIMEOUT_MILLISECONDS);
}

/** Where an interaction gets its connection, and a new one after the connection ended. */
export interface TerminalSource {
    readonly current: () => OpenTerminal;
    /** Opens the terminal again after its connection ended for `reason`; null when it must not be reopened. */
    readonly reopen: (reason: string) => Promise<OpenTerminal | null>;
}

/** A connection that ended for good as the error an agent can act on. */
export function connectionEndedError(reason: string): ClaytonError {
    return reason === "access-ended"
        ? new ClaytonError("access_ended", "This agent no longer has access.")
        : new ClaytonError("connection_lost", `The terminal connection ended (${reason}).`);
}

/**
 * Types `text` and presses `keys`, each sent on its own, waits as `waitFor` says, and reads the screen. With input and
 * nothing else to wait for, it waits until output settles for a second. When the connection ends during the wait and
 * the source opens a new one, the wait goes on there for the time left; the input is never sent twice.
 */
export async function performInteraction(source: TerminalSource, options: InteractOptions): Promise<InteractResult> {
    const inputs = [
        ...(options.text === undefined || options.text === "" ? [] : [options.text]),
        ...keyInputs(options.keys ?? []),
    ];
    const timeout = timeoutOf(options);
    const deadline = Date.now() + timeout;
    const plan = planWait(options.waitFor, inputs.length > 0, timeout);
    const { signal } = options;
    throwIfCancelled(signal);
    let terminal = source.current();
    for (const [index, input] of inputs.entries()) {
        if (index > 0) {
            await new Promise((resolve) => setTimeout(resolve, KEYSTROKE_GAP_MILLISECONDS));
            throwIfCancelled(signal);
        }
        terminal.sendInput(input);
    }
    let waited: WaitResult = { outcome: "not-waited", matchedText: null };
    let baseline: readonly number[] | undefined;
    while (plan !== null) {
        const attempt = await waitForOutput(
            terminal,
            { ...plan, timeout: Math.max(deadline - Date.now(), 0) },
            baseline,
            signal,
        );
        if (attempt.kind === "finished") {
            waited = attempt.result;
            break;
        }
        throwIfCancelled(signal);
        const reopened = await source.reopen(attempt.ended);
        if (reopened === null) {
            throw connectionEndedError(attempt.ended);
        }
        terminal = reopened;
        baseline = attempt.baseline;
    }
    return {
        screen: await terminal.readFrame(Math.min(Math.max(options.history ?? 0, 0), MAX_HISTORY_LINES)),
        waited: waited.outcome,
        matchedText: waited.matchedText,
        exitCode: terminal.exitCode(),
        programStatus: terminal.programStatus().status,
        sharedProgram: terminal.sharedProgram(),
    };
}
