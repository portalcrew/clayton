import type { ProgramStatus } from "@clayton/client";
import { type Key, keyInputs } from "./keys.ts";
import type { OpenTerminal, TerminalScreen } from "./terminal.ts";
import { planWait, type WaitFor, type WaitOutcome, type WaitResult, waitForOutput } from "./wait.ts";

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

/**
 * Types `text` and presses `keys` in an open terminal, each sent on its own, waits as `waitFor` says, and reads the
 * screen. With input and nothing else to wait for, it waits until output settles for a second.
 */
export async function performInteraction(terminal: OpenTerminal, options: InteractOptions): Promise<InteractResult> {
    const inputs = [
        ...(options.text === undefined || options.text === "" ? [] : [options.text]),
        ...keyInputs(options.keys ?? []),
    ];
    const plan = planWait(options.waitFor, inputs.length > 0, timeoutOf(options));
    for (const [index, input] of inputs.entries()) {
        if (index > 0) {
            await new Promise((resolve) => setTimeout(resolve, KEYSTROKE_GAP_MILLISECONDS));
        }
        terminal.sendInput(input);
    }
    const waited: WaitResult =
        plan === null ? { outcome: "not-waited", matchedText: null } : await waitForOutput(terminal, plan);
    return {
        screen: await terminal.readFrame(Math.min(Math.max(options.history ?? 0, 0), MAX_HISTORY_LINES)),
        waited: waited.outcome,
        matchedText: waited.matchedText,
        exitCode: terminal.exitCode(),
        programStatus: terminal.programStatus().status,
        sharedProgram: terminal.sharedProgram(),
    };
}
