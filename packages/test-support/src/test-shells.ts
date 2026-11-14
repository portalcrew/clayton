import { join } from "node:path";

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

/** A full-screen program that redraws itself every 50 ms until "q" is pressed. Runs anywhere Node does. */
export const redrawingTuiCommand: readonly string[] = [
    process.execPath,
    join(import.meta.dirname, "redrawing-tui.mjs"),
];

/**
 * A program that reports its status with OSC 7501, as Claude Code does, once the terminal answers its query: idle,
 * working on "g", blocked on permission, then done and idle again on "y". It exits with code 0 on "q".
 */
export const statusReportingTuiCommand: readonly string[] = [
    process.execPath,
    join(import.meta.dirname, "status-reporting-tui.mjs"),
];
