import type { ExecutableQuery, ManagementRequest, ManagementState, ViewerConnection } from "@clayton/client";

export interface ShellChoice {
    readonly id: string;
    readonly label: string;
    readonly request: ManagementRequest;
}

interface Candidate {
    readonly id: string;
    readonly label: string;
    readonly searches: readonly ExecutableQuery[];
}

const windows: readonly Candidate[] = [
    { id: "cmd", label: "Command Prompt", searches: [{ location: "system", relative: "cmd.exe" }] },
    {
        id: "powershell",
        label: "Windows PowerShell 5.1",
        searches: [{ location: "system", relative: "WindowsPowerShell/v1.0/powershell.exe" }],
    },
    {
        id: "pwsh",
        label: "PowerShell 7",
        searches: [
            { location: "programs", relative: "PowerShell/7/pwsh.exe" },
            { location: "path", relative: "pwsh.exe" },
        ],
    },
    {
        id: "git-bash",
        label: "Git Bash",
        searches: [{ location: "programs", relative: "Git/bin/bash.exe" }],
    },
];

const unix: readonly Candidate[] = (
    [
        ["bash", "Bash"],
        ["zsh", "Zsh"],
        ["fish", "Fish"],
        ["sh", "sh"],
        ["pwsh", "PowerShell 7"],
        ["dash", "Dash"],
    ] as const
).map(([name, label]) => ({
    id: name,
    label,
    searches: [
        { location: "path", relative: name },
        { location: "unix", relative: name },
    ],
}));

export async function detectShellChoices(
    platform: NonNullable<ManagementState["executableProbe"]>,
    hostProfiles: Readonly<ManagementState["profiles"]>,
    files: ViewerConnection["files"],
    signal: AbortSignal,
): Promise<readonly ShellChoice[]> {
    const candidates = platform === "windows" ? windows : unix;
    const found = await files.probeExecutables(
        candidates.flatMap(({ searches }) => searches),
        signal,
    );
    let offset = 0;
    const choices: ShellChoice[] = [];
    for (const { id, label, searches } of candidates) {
        const executable = searches.find((_, index) => found[offset + index]);
        offset += searches.length;
        if (executable !== undefined) {
            choices.push({ id, label, request: { action: "launch", executable, label } });
        }
    }
    const available = new Set(choices.map(({ id }) => id));
    for (const { id, label } of hostProfiles) {
        if (id.startsWith("wsl:") || id.startsWith("adb:") || (id === "git-bash" && !available.has(id))) {
            choices.push({ id, label, request: { action: "create", profileId: id } });
        }
    }
    return choices;
}
