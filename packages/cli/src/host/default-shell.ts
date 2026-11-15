import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * The program `clayton share` runs when no command is given. On Linux and macOS that is the login shell, falling back to
 * zsh on macOS, whose default it is, and to sh elsewhere. On Windows it is
 * PowerShell 7 (`pwsh.exe`) when it is installed, otherwise Windows PowerShell, which every supported Windows has.
 */
export function defaultShell(environment: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
    if (platform === "win32") {
        return isOnPath("pwsh.exe", environment) ? "pwsh.exe" : "powershell.exe";
    }
    const shell = environment["SHELL"];
    if (shell !== undefined && shell.length > 0) {
        return shell;
    }
    return platform === "darwin" ? "/bin/zsh" : "/bin/sh";
}

function isOnPath(executable: string, environment: NodeJS.ProcessEnv): boolean {
    // Windows environment names are case-insensitive, but a copied environment object is not.
    const path = Object.entries(environment).find(([name]) => name.toUpperCase() === "PATH")?.[1] ?? "";
    return path
        .split(delimiter)
        .filter((directory) => directory.length > 0)
        .some((directory) => existsSync(join(directory, executable)));
}
