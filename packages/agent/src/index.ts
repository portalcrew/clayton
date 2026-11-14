import { ClaytonError, createClaytonApi } from "@clayton/client";
import { parseAccess, type TerminalAccess } from "./access.ts";
import { type Key, keySequences } from "./keys.ts";
import { parseLink } from "./link.ts";
import { openTerminal, type TerminalScreen } from "./terminal.ts";
import { type WaitOutcome, waitForOutput } from "./wait.ts";

export { loadAccess, saveAccess, type TerminalAccess } from "./access.ts";
export type { Key } from "./keys.ts";
export type { TerminalScreen } from "./terminal.ts";
export type { WaitOutcome } from "./wait.ts";

export interface InteractResult {
    readonly screen: TerminalScreen;
    readonly waited: WaitOutcome;
    /** The shared program's exit code once it has exited, otherwise null. */
    readonly exitCode: number | null;
}

const DEFAULT_TIMEOUT_MILLISECONDS = 30_000;
const DEFAULT_SETTLE_MILLISECONDS = 1_000;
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
 * by default until output settles for a second; `waitFor.text` waits until that text is on screen after the input.
 * It never changes the terminal's size: it reads at the size the people using the terminal chose.
 */
export async function interact(options: {
    readonly access: TerminalAccess;
    readonly text?: string;
    readonly keys?: readonly Key[];
    /** What to wait for after the input; `"nothing"` returns as soon as the input is sent. */
    readonly waitFor?: { readonly text?: string; readonly settleMilliseconds?: number } | "nothing";
    /** How long to wait for the terminal and for output: 30 seconds by default, at most 120. */
    readonly timeoutMilliseconds?: number;
    readonly signal?: AbortSignal;
}): Promise<InteractResult> {
    const access = parseAccess(options.access);
    const timeout = Math.min(options.timeoutMilliseconds ?? DEFAULT_TIMEOUT_MILLISECONDS, MAX_TIMEOUT_MILLISECONDS);
    const input = (options.text ?? "") + keySequences(options.keys ?? []);
    const waitFor = options.waitFor === "nothing" ? null : options.waitFor;
    const waitText = waitFor?.text;
    const settle =
        options.waitFor === "nothing"
            ? null
            : (waitFor?.settleMilliseconds ??
              (input.length > 0 && waitText === undefined ? DEFAULT_SETTLE_MILLISECONDS : null));

    const terminal = await openTerminal(access, timeout, options.signal);
    try {
        if (input.length > 0) {
            terminal.sendInput(input);
        }
        const waited =
            waitText === undefined && settle === null
                ? "not-waited"
                : await waitForOutput(terminal, { text: waitText, settle, timeout, afterInput: input.length > 0 });
        return { screen: await terminal.read(), waited, exitCode: terminal.exitCode() };
    } finally {
        terminal.close();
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
