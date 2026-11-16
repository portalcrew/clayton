import { ClaytonError, createClaytonApi, type ProgramStatus } from "@clayton/client";
import { parseAccess, type TerminalAccess } from "./access.ts";
import { type Key, keyInputs } from "./keys.ts";
import { parseLink } from "./link.ts";
import { openTerminal, type TerminalScreen } from "./terminal.ts";
import { planWait, type WaitFor, type WaitOutcome, type WaitResult, waitForOutput } from "./wait.ts";

export type { ProgramState, ProgramStatus } from "@clayton/client";
export { loadAccess, saveAccess, type TerminalAccess } from "./access.ts";
export { downloadFile, type FileEntry, listFiles, uploadFile } from "./files.ts";
export type { Key } from "./keys.ts";
export type { TerminalScreen } from "./terminal.ts";
export type { WaitFor, WaitOutcome } from "./wait.ts";

export interface InteractResult {
    readonly screen: TerminalScreen;
    readonly waited: WaitOutcome;
    /** The shared program's exit code once it has exited, otherwise null. */
    readonly exitCode: number | null;
    /**
     * What the program last reported about itself, for programs that report their status as Claude Code does:
     * `blocked` with kind `permission` means it waits for a person to allow something. `none` when it reports nothing.
     */
    readonly programStatus: ProgramStatus;
    /** Which of the awaited texts appeared, when `waited` is `text-appeared`; otherwise null. */
    readonly matchedText: string | null;
    /**
     * The command line the terminal was shared with, such as a shell or `claude`. When that program exits, the shared
     * terminal ends and nobody can start it again remotely. Null from a host that does not say.
     */
    readonly sharedProgram: string | null;
}

const DEFAULT_TIMEOUT_MILLISECONDS = 30_000;
const MAX_TIMEOUT_MILLISECONDS = 600_000;
/**
 * Programs such as coding agents take bytes that arrive together as a paste: Enter typed with the text inserts a line
 * instead of submitting, and two Ctrl-C become text. Text and each key are therefore sent this far apart.
 */
const KEYSTROKE_GAP_MILLISECONDS = 100;

/**
 * Joins a shared terminal with a one-time sharing link and returns the access to keep. The link's fragment holds the
 * encryption secret; only the one-time ticket is sent to Clayton.
 */
export async function joinTerminal(options: {
    /** The sharing link exactly as shared: the full URL, including the fragment after `#`. */
    readonly link: string;
    /** How the device list shows this agent, such as "<agent name> · <operating system>". */
    readonly label?: string;
    readonly signal?: AbortSignal;
}): Promise<TerminalAccess> {
    const signal = options.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MILLISECONDS);
    const link = parseLink(options.link.trim());
    const joined = await createClaytonApi(link.origin, fetch).joinDevice(
        link.computerId,
        { ticket: link.ticket, label: options.label ?? "AI agent" },
        signal,
    );
    return {
        version: 1,
        origin: link.origin,
        computerId: link.computerId,
        deviceId: joined.deviceId,
        deviceCredential: joined.deviceCredential,
        encryptionSecret: link.encryptionSecret,
        accessExpiresAt: joined.accessExpiresAt,
    };
}

/**
 * Opens the terminal, optionally types `text` and presses `keys`, each sent on its own so a program does not take them
 * for a paste, waits, and returns the screen. With input it waits
 * by default until output settles for a second; `waitFor` can wait for text, for the program to exit, or for nothing.
 * It never changes the terminal's size: it reads at the size the people using the terminal chose.
 */
export async function interact(options: {
    readonly access: TerminalAccess;
    readonly text?: string;
    readonly keys?: readonly Key[];
    readonly waitFor?: WaitFor;
    /** How long to wait for the terminal and for output: 30 seconds by default, at most 600. */
    readonly timeoutMilliseconds?: number;
    readonly signal?: AbortSignal;
}): Promise<InteractResult> {
    const access = parseAccess(options.access);
    const timeout = Math.min(options.timeoutMilliseconds ?? DEFAULT_TIMEOUT_MILLISECONDS, MAX_TIMEOUT_MILLISECONDS);
    const inputs = [
        ...(options.text === undefined || options.text === "" ? [] : [options.text]),
        ...keyInputs(options.keys ?? []),
    ];
    const plan = planWait(options.waitFor, inputs.length > 0, timeout);

    const terminal = await openTerminal(access, timeout, options.signal);
    try {
        for (const [index, input] of inputs.entries()) {
            if (index > 0) {
                await new Promise((resolve) => setTimeout(resolve, KEYSTROKE_GAP_MILLISECONDS));
            }
            terminal.sendInput(input);
        }
        const waited: WaitResult =
            plan === null ? { outcome: "not-waited", matchedText: null } : await waitForOutput(terminal, plan);
        return {
            screen: await terminal.readFrame(),
            waited: waited.outcome,
            matchedText: waited.matchedText,
            exitCode: terminal.exitCode(),
            programStatus: terminal.programStatus().status,
            sharedProgram: terminal.sharedProgram(),
        };
    } finally {
        await terminal.close();
    }
}

/**
 * Ends this agent's access; the people using the terminal see it leave the device list. Leaving again, or after the
 * access already ended, succeeds too.
 */
export async function leaveTerminal(options: {
    readonly access: TerminalAccess;
    readonly signal?: AbortSignal;
}): Promise<void> {
    const access = parseAccess(options.access);
    try {
        await createClaytonApi(access.origin, fetch).endDevice(
            access.computerId,
            access.deviceCredential,
            access.deviceId,
            options.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MILLISECONDS),
        );
    } catch (error) {
        if (error instanceof ClaytonError && (error.code === "access_ended" || error.code === "unauthorized")) {
            return;
        }
        throw error;
    }
}
