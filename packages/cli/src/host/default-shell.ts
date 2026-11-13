import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * The program `clayton share` runs when no command is given. On Linux that is the login shell. On Windows it is
 * PowerShell 7 (`pwsh.exe`) when it is installed, otherwise Windows PowerShell, which every supported Windows has.
 */
export function defaultShell(environment: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
    if (platform === "win32") {
        return isOnPath("pwsh.exe", environment) ? "pwsh.exe" : "powershell.exe";
    }
    const shell = environment["SHELL"];
    return shell !== undefined && shell.length > 0 ? shell : "/bin/sh";
}

function isOnPath(executable: string, environment: NodeJS.ProcessEnv): boolean {
    // Windows environment names are case-insensitive, but a copied environment object is not.
    const path = Object.entries(environment).find(([name]) => name.toUpperCase() === "PATH")?.[1] ?? "";
    return path
        .split(delimiter)
        .filter((directory) => directory.length > 0)
        .some((directory) => existsSync(join(directory, executable)));
}
