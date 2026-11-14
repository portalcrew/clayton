import { type ChildProcess, type ChildProcessByStdio, spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { temporaryStateDirectory } from "./state-directory.ts";

const entrypoint = join(import.meta.dirname, "../../cli/src/cli/entrypoint.ts");

/** A `clayton share` process started exactly as a person would, without an interactive local terminal. */
/** Stops on `await using`, like `stop()`. */
export interface SharedTerminal extends AsyncDisposable {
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
    const stop = async () => {
        stopProcess(child);
        await exited;
        await owned?.[Symbol.asyncDispose]();
    };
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
        stop,
        [Symbol.asyncDispose]: stop,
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
