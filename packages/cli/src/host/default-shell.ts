/** The program `clayton share` runs when no command is given: the user's login shell, or PowerShell on Windows. */
export function defaultShell(environment: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
    if (platform === "win32") {
        return "powershell.exe";
    }
    const shell = environment["SHELL"];
    return shell !== undefined && shell.length > 0 ? shell : "/bin/sh";
}
