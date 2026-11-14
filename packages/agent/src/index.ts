import { ClaytonError, createClaytonApi, type ProgramStatus } from "@clayton/client";
import { parseAccess, type TerminalAccess } from "./access.ts";
import { type Key, keySequences } from "./keys.ts";
import { parseLink } from "./link.ts";
import { openTerminal, type TerminalScreen } from "./terminal.ts";
import { planWait, type WaitFor, type WaitOutcome, waitForOutput } from "./wait.ts";

export type { ProgramState, ProgramStatus } from "@clayton/client";
export { loadAccess, saveAccess, type TerminalAccess } from "./access.ts";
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
}

const DEFAULT_TIMEOUT_MILLISECONDS = 30_000;
const MAX_TIMEOUT_MILLISECONDS = 120_000;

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
 * Opens the terminal, optionally types `text` and presses `keys`, waits, and returns the screen. With input it waits
 * by default until output settles for a second; `waitFor` can wait for text, for the program to exit, or for nothing.
 * It never changes the terminal's size: it reads at the size the people using the terminal chose.
 */
export async function interact(options: {
    readonly access: TerminalAccess;
    readonly text?: string;
    readonly keys?: readonly Key[];
    readonly waitFor?: WaitFor;
    /** How long to wait for the terminal and for output: 30 seconds by default, at most 120. */
    readonly timeoutMilliseconds?: number;
    readonly signal?: AbortSignal;
}): Promise<InteractResult> {
    const access = parseAccess(options.access);
    const timeout = Math.min(options.timeoutMilliseconds ?? DEFAULT_TIMEOUT_MILLISECONDS, MAX_TIMEOUT_MILLISECONDS);
    const input = (options.text ?? "") + keySequences(options.keys ?? []);
    const plan = planWait(options.waitFor, input.length > 0, timeout);

    const terminal = await openTerminal(access, timeout, options.signal);
    try {
        if (input.length > 0) {
            terminal.sendInput(input);
        }
        const waited = plan === null ? "not-waited" : await waitForOutput(terminal, plan);
        return {
            screen: await terminal.readFrame(),
            waited,
            exitCode: terminal.exitCode(),
            programStatus: terminal.programStatus().status,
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
