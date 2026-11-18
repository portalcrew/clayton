// Argument normalization and preview priority adapted from stablyai/orca at
// 2f5abbcc3cce3f84348e419aafa3cbad032d7953, native-chat-tool-summary.ts (MIT).
const primaryKeys = ["query", "pattern", "directory", "command", "cmd", "url", "description"];

export function normalizeToolInput(input: unknown): unknown {
    if (typeof input !== "string") {
        return input;
    }
    const first = input.trimStart()[0];
    if (first !== "{" && first !== "[") {
        return input;
    }
    try {
        const parsed: unknown = JSON.parse(input);
        return parsed !== null && typeof parsed === "object" ? parsed : input;
    } catch {
        return input;
    }
}

function primaryArgument(input: unknown): string {
    if (typeof input === "string") {
        return input.trim();
    }
    if (Array.isArray(input) && input.every((value) => typeof value === "string")) {
        return input.join(" ");
    }
    return "";
}

export function toolInputDisplay(input: unknown): { readonly preview: string; readonly detail: string } {
    const value = normalizeToolInput(input);
    let argument = primaryArgument(value);
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        const search = ["query", "pattern"].some((key) => primaryArgument(Reflect.get(value, key)) !== "");
        const pathKeys = search ? ["file_path", "filePath"] : ["file_path", "filePath", "path", "notebook_path"];
        for (const key of [...pathKeys, ...primaryKeys]) {
            argument = primaryArgument(Reflect.get(value, key));
            if (argument !== "") {
                break;
            }
        }
    }
    const preview = argument.replace(/\s+/gu, " ");
    return {
        preview: preview.length <= 120 ? preview : preview.slice(0, 117).concat("..."),
        detail: typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? ""),
    };
}
