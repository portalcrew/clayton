import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runClayton, startLocalRelay, startSharedTerminal, temporaryStateDirectory } from "@clayton/test-support";
import * as v from "valibot";
import { expect, test } from "vitest";
import { joinAsViewer } from "./support/test-viewer.ts";

const execFileAsync = promisify(execFile);
const runningHost = v.object({
    code: v.literal(0),
    stdout: v.pipe(v.string(), v.parseJson(), v.object({ pid: v.pipe(v.number(), v.safeInteger()) })),
});

async function hostPid(stateDirectory: string): Promise<number> {
    return v.parse(runningHost, await runClayton(["status", "--json"], stateDirectory)).stdout.pid;
}

test.runIf(process.platform === "win32")(
    "Given a Windows host stays running, When a PowerShell terminal executes a long line and exits, Then its console is released and the next terminal can run input",
    async () => {
        const relay = await startLocalRelay();
        await using _relayLifetime = { [Symbol.asyncDispose]: relay.close };
        await using state = await temporaryStateDirectory();
        const options = { stateDirectory: state.path };
        const command = ["pwsh.exe", "-NoLogo", "-NoProfile"];
        await using first = await startSharedTerminal(relay.origin, command, options);
        const viewer = await joinAsViewer(first.link);
        await viewer.waitForScreen(/PS [^>]*>/u);

        viewer.connection.sendInput(
            `try { $null = '${"x".repeat(400)}'; Write-Output ('clayton-pty-' + (40 + 2)) } finally {}\r`,
        );
        await viewer.waitForScreen(/clayton-pty-42/u);
        viewer.connection.sendInput("exit\r");
        await viewer.closed;

        const pid = await hostPid(state.path);
        const { stdout } = await execFileAsync(
            "powershell.exe",
            [
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                `@(Get-CimInstance Win32_Process -Filter "ParentProcessId=${pid} AND (Name='conhost.exe' OR Name='OpenConsole.exe')").Count`,
            ],
            { timeout: 5_000, windowsHide: true },
        );
        expect(stdout.trim()).toBe("0");

        await using second = await startSharedTerminal(relay.origin, command, options);
        const next = await joinAsViewer(second.link);
        await next.waitForScreen(/PS [^>]*>/u);
        next.connection.sendInput("Write-Output ('clayton-pty-' + (40 + 3))\r");
        await next.waitForScreen(/clayton-pty-43/u);
        expect(await hostPid(state.path)).toBe(pid);
        next.connection.close();
    },
);
