import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ClaytonError, type JsonScriptRequest } from "@clayton/client";
import { resolveExecutable } from "./resolve-executable.ts";

const run = promisify(execFile);
// Windows PowerShell needs its module paths and configured cache in background hosts.
const powershellEnvironment = [
    "SystemRoot",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "LOCALAPPDATA",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramW6432",
    "PSModulePath",
    "PSModuleAnalysisCachePath",
] as const;
// This program is constant. Caller code and data travel through stdin, outside the process arguments.
const bootstrap = Buffer.from(
    [
        "$ErrorActionPreference = 'Stop'",
        "[Console]::InputEncoding = New-Object Text.UTF8Encoding($false)",
        "[Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)",
        "$request = ConvertFrom-Json -InputObject ([Console]::ReadLine())",
        "& ([ScriptBlock]::Create([string]$request.script)) ([string]$request.input)",
    ].join("\n"),
    "utf16le",
).toString("base64");

export function jsonScriptCapability(platform: NodeJS.Platform): "powershell" | undefined {
    return platform === "win32" ? "powershell" : undefined;
}

export async function runJsonScript(
    { script, input }: JsonScriptRequest,
    cwd: string,
    env: NodeJS.ProcessEnv,
    lifetime: AbortSignal,
): Promise<string> {
    try {
        JSON.parse(input);
    } catch (cause) {
        throw new ClaytonError("script_invalid_input", "The script input must be JSON.", { cause });
    }
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(10_000)]);
    try {
        const executable = await resolveExecutable(
            { location: "system", relative: "WindowsPowerShell/v1.0/powershell.exe" },
            env,
            signal,
        );
        if (executable === null) {
            throw new ClaytonError("script_unsupported", "Windows PowerShell is unavailable.");
        }
        const result = run(executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", bootstrap], {
            cwd,
            env: Object.fromEntries(powershellEnvironment.map((name) => [name, process.env[name]])),
            signal,
            maxBuffer: 160 * 1024,
            windowsHide: true,
            encoding: "utf8",
        });
        const stdin = result.child.stdin;
        // A process that exits early can close its pipe before consuming the input. Use the process result for errors.
        stdin?.on("error", () => undefined);
        stdin?.end(`${JSON.stringify({ script, input })}\n`, "utf8");
        const { stdout } = await result;
        signal.throwIfAborted();
        try {
            JSON.parse(stdout);
        } catch (cause) {
            throw new ClaytonError("script_invalid_output", "The script did not return exactly one JSON value.", {
                cause,
            });
        }
        return stdout.trim();
    } catch (cause) {
        lifetime.throwIfAborted();
        if (cause instanceof ClaytonError) {
            throw cause;
        }
        throw signal.aborted
            ? new ClaytonError("script_timeout", "The script took too long to run.", { cause })
            : new ClaytonError("script_failed", "The JSON script failed.", { cause });
    }
}
