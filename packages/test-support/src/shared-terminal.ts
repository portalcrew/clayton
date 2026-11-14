import { type ChildProcess, type ChildProcessByStdio, spawn, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";

const entrypoint = join(import.meta.dirname, "../../cli/src/cli/entrypoint.ts");

/** A `clayton share` process started exactly as a person would, without an interactive local terminal. */
export interface SharedTerminal {
    readonly link: URL;
    readonly stateDirectory: string;
    readonly output: () => string;
    /** Resolves once the process has written output matching `pattern`; rejects if it exits first. */
    readonly waitForOutput: (pattern: RegExp) => Promise<void>;
    readonly exited: Promise<number | null>;
    readonly stop: () => Promise<void>;
}

export async function startSharedTerminal(
    relayOrigin: string,
    command: readonly string[],
    options: { readonly stateDirectory?: string } = {},
): Promise<SharedTerminal> {
    // A scenario that passes no state directory gets its own, removed when the terminal stops.
    const owned = options.stateDirectory === undefined ? await temporaryStateDirectory() : null;
    const stateDirectory = options.stateDirectory ?? owned?.path ?? "";
    const child: ChildProcessByStdio<Writable, Readable, Readable> = spawn(
        process.execPath,
        [entrypoint, "share", "--relay", relayOrigin, "--no-wait", "--", ...command],
        {
            env: { ...process.env, CLAYTON_STATE_DIRECTORY: stateDirectory, CLAYTON_RELAY: "" },
            stdio: ["pipe", "pipe", "pipe"],
        },
    );
    let output = "";
    const watchers = new Set<() => void>();
    const append = (chunk: string) => {
        output += chunk;
        for (const watcher of watchers) {
            watcher();
        }
    };
    child.stdout.setEncoding("utf8").on("data", append);
    child.stderr.setEncoding("utf8").on("data", append);
    const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
    const link = await new Promise<URL>((resolve, reject) => {
        const look = () => {
            const match = /(https?:\/\/\S+\/terminal\/\S+#\S+)/u.exec(output);
            if (match?.[1] !== undefined) {
                child.stdout.off("data", look);
                resolve(new URL(match[1]));
            }
        };
        child.stdout.on("data", look);
        void exited.then((code) => reject(new Error(`clayton share exited with ${code}:\n${output}`)));
    });
    return {
        link,
        stateDirectory,
        output: () => output,
        waitForOutput: (pattern) =>
            new Promise((resolve, reject) => {
                const check = () => {
                    if (pattern.test(output)) {
                        watchers.delete(check);
                        resolve();
                    }
                };
                watchers.add(check);
                void exited.then(() => {
                    watchers.delete(check);
                    reject(new Error(`clayton share exited before printing ${pattern}:\n${output}`));
                });
                check();
            }),
        exited,
        stop: async () => {
            stopProcess(child);
            await exited;
            await owned?.[Symbol.asyncDispose]();
        },
    };
}

/** Runs a one-shot `clayton` command against the given state directory. */
export async function runClayton(
    args: readonly string[],
    stateDirectory: string,
): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
    const child = spawn(process.execPath, [entrypoint, ...args], {
        env: { ...process.env, CLAYTON_STATE_DIRECTORY: stateDirectory },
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

/**
 * Stops `clayton share` the way a person would. On Linux that is SIGTERM, which it handles by ending the shared
 * program. Windows cannot deliver SIGTERM to a console process, so the process tree is ended instead.
 */
function stopProcess(child: ChildProcess): void {
    if (process.platform === "win32" && child.pid !== undefined) {
        spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        return;
    }
    child.kill("SIGTERM");
}

/** A shell to share in scenarios, and a command line that makes it print `<label>-<a + b>`. */
export interface TestShell {
    readonly name: string;
    readonly command: readonly string[];
    readonly printSum: (label: string, a: number, b: number) => string;
    /** A command line that makes the shell itself pause for a second before the next command. */
    readonly pause: string;
}

const posixSum = (label: string, a: number, b: number) => `echo ${label}-$((${a} + ${b}))`;
const powerShellSum = (label: string, a: number, b: number) => `Write-Output ("${label}-" + (${a} + ${b}))`;

/**
 * Every shell scenarios must work with on this platform. The typed input never contains the printed result, so seeing
 * `<label>-<sum>` proves the shell ran the command rather than merely echoing keystrokes.
 */
export const testShells: readonly [TestShell, ...TestShell[]] =
    process.platform === "win32"
        ? [
              {
                  name: "Windows PowerShell",
                  command: ["powershell.exe", "-NoLogo", "-NoProfile"],
                  printSum: powerShellSum,
                  pause: "Start-Sleep -Seconds 1",
              },
              {
                  name: "PowerShell 7",
                  command: ["pwsh.exe", "-NoLogo", "-NoProfile"],
                  printSum: powerShellSum,
                  pause: "Start-Sleep -Seconds 1",
              },
              {
                  name: "Command Prompt",
                  command: ["cmd.exe", "/d"],
                  // `call` expands the variable after `set /a` assigned it; a plain `%sum%` expands too early.
                  printSum: (label, a, b) => `set /a sum=${a}+${b} >nul & call echo ${label}-%sum%`,
                  pause: "ping -n 2 127.0.0.1 >nul",
              },
          ]
        : [
              { name: "sh", command: ["sh"], printSum: posixSum, pause: "sleep 1" },
              { name: "bash", command: ["bash", "--norc", "--noprofile"], printSum: posixSum, pause: "sleep 1" },
          ];

/** The shell for scenarios whose subject is not the shell itself. */
export const testShell: TestShell = testShells[0];

/** A private, empty Clayton state directory that `await using` removes when the scenario ends. */
export interface StateDirectory extends AsyncDisposable {
    readonly path: string;
}

export async function temporaryStateDirectory(): Promise<StateDirectory> {
    const path = await mkdtemp(join(tmpdir(), "clayton-state-"));
    return { path, [Symbol.asyncDispose]: () => rm(path, { recursive: true, force: true }) };
}

/** A full-screen program that redraws itself every 50 ms until "q" is pressed. Runs anywhere Node does. */
export const redrawingTuiCommand: readonly string[] = [
    process.execPath,
    join(import.meta.dirname, "redrawing-tui.mjs"),
];
