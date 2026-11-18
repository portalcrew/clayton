// Fence labels adapted from stablyai/orca's rich-markdown-code-block-languages.ts at
// 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
const languages = [
    { id: "bash", label: "Bash", aliases: ["sh", "shell", "zsh"] },
    { id: "css", label: "CSS", aliases: [] },
    { id: "diff", label: "Diff", aliases: ["patch"] },
    { id: "go", label: "Go", aliases: ["golang"] },
    { id: "html", label: "HTML", aliases: [] },
    { id: "javascript", label: "JavaScript", aliases: ["js"] },
    { id: "json", label: "JSON", aliases: [] },
    { id: "powershell", label: "PowerShell", aliases: ["pwsh", "ps1"] },
    { id: "python", label: "Python", aliases: ["py"] },
    { id: "rust", label: "Rust", aliases: ["rs"] },
    { id: "sql", label: "SQL", aliases: [] },
    { id: "typescript", label: "TypeScript", aliases: ["ts"] },
    { id: "yaml", label: "YAML", aliases: ["yml"] },
] as const;

export type HighlightLanguage = Exclude<(typeof languages)[number]["id"], "diff">;

export function codeLanguage(tag: string | undefined) {
    const key = tag?.toLowerCase();
    return languages.find(({ id, aliases }) => id === key || aliases.some((alias) => alias === key));
}
