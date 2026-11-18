import { spawn } from "node:child_process";
import { join } from "node:path";
import { openPrimaryTerminal } from "./computer-terminal.ts";
import { temporaryStateDirectory } from "./state-directory.ts";

const entrypoint =
    process.env["CLAYTON_TEST_CLI_ENTRY"] ?? join(import.meta.dirname, "../../cli/src/cli/entrypoint.ts");

/** What `clayton status --json` reports about the shared terminal, or null when nothing is shared. */
interface SharedTerminalStatus {
    readonly sharing: { readonly kind: string; readonly reason?: string };
    readonly viewers: number;
    readonly attached: number;
}

/**
 * A terminal shared with `clayton share`, run exactly as an agent would: without an interactive local terminal, so the
 * command prints the link and returns while the background host keeps the terminal. Stops the host on `await using`.
 */
export interface SharedTerminal extends AsyncDisposable {
    readonly link: URL;
    readonly computerLink: URL;
    readonly stateDirectory: string;
    /** What `clayton share` printed. */
    readonly output: string;
    /** Resolves once `clayton status` reports a terminal that `matches`, or no terminal when `matches` is null. */
    readonly waitForStatus: (matches: ((status: SharedTerminalStatus) => boolean) | null) => Promise<void>;
    /** Resolves once the shared program has exited. */
    readonly exited: () => Promise<void>;
    readonly stop: () => Promise<void>;
}

export async function startSharedTerminal(
    relayOrigin: string,
    command: readonly string[],
    options: { readonly stateDirectory?: string; readonly cliEntry?: string } = {},
): Promise<SharedTerminal> {
    // A scenario that passes no state directory gets its own, removed when the terminal stops.
    const owned = options.stateDirectory === undefined ? await temporaryStateDirectory() : null;
    const stateDirectory = options.stateDirectory ?? owned?.path ?? "";
    const shared = await runClayton(
        ["share", "--relay", relayOrigin, "--", ...command],
        stateDirectory,
        options.cliEntry,
    );
    const output = shared.stdout + shared.stderr;
    const match = /(https?:\/\/\S+\/(?:terminal|computer)\/\S+#\S+)/u.exec(shared.stdout);
    if (shared.code !== 0 || match?.[1] === undefined) {
        await stopHost(stateDirectory, options.cliEntry);
        await owned?.[Symbol.asyncDispose]();
        throw new Error(`clayton share exited with ${String(shared.code)}:\n${output}`);
    }
    const waitForStatus = async (matches: ((status: SharedTerminalStatus) => boolean) | null) => {
        const deadline = Date.now() + 20_000;
        let last = "";
        while (Date.now() < deadline) {
            const result = await runClayton(["status", "--json"], stateDirectory, options.cliEntry);
            last = result.stdout;
            const status: unknown = JSON.parse(result.stdout);
            const terminal =
                typeof status === "object" && status !== null ? (Reflect.get(status, "terminal") ?? null) : null;
            if (matches === null ? terminal === null : terminal !== null && matches(terminal)) {
                return;
            }
            await new Promise((resolve) => setTimeout(resolve, 200));
        }
        throw new Error(`clayton status never reported the awaited terminal; last:\n${last}`);
    };
    const computerLink = new URL(match[1]);
    const link = await openPrimaryTerminal(computerLink).catch(async (error: unknown) => {
        await stopHost(stateDirectory, options.cliEntry);
        await owned?.[Symbol.asyncDispose]();
        throw error;
    });
    let stopped = false;
    const stop = async () => {
        if (stopped) {
            return;
        }
        stopped = true;
        await stopHost(stateDirectory, options.cliEntry);
        await owned?.[Symbol.asyncDispose]();
    };
    return {
        link,
        computerLink,
        stateDirectory,
        output,
        waitForStatus,
        exited: () => waitForStatus(null),
        stop,
        [Symbol.asyncDispose]: stop,
    };
}

/** Stops the background host of a state directory, ending its shared program. */
async function stopHost(stateDirectory: string, cliEntry = entrypoint): Promise<void> {
    const result = await runClayton(["stop"], stateDirectory, cliEntry);
    if (result.code !== 0) {
        throw new Error(`clayton stop exited with ${String(result.code)}:\n${result.stdout}${result.stderr}`);
    }
}

/** Runs a one-shot `clayton` command against the given state directory. */
export async function runClayton(
    args: readonly string[],
    stateDirectory: string,
    cliEntry = entrypoint,
    environment: NodeJS.ProcessEnv = process.env,
): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
    const child = spawn(process.execPath, [cliEntry, ...args], {
        env: { ...environment, CLAYTON_STATE_DIRECTORY: stateDirectory },
        stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
        stderr += chunk;
    });
    const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
    return { code, stdout, stderr };
}

/** The Computer a sharing link opens, read from its `/terminal/<computerId>` path. */
export function computerIdFromLink(link: URL): string {
    return decodeURIComponent(link.pathname.split("/").at(-1) ?? "");
}
