import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import type { ExecutableQuery } from "@clayton/client";

export async function resolveExecutable(
    query: ExecutableQuery,
    environment: NodeJS.ProcessEnv,
    signal: AbortSignal,
): Promise<string | null> {
    const windows = process.platform === "win32";
    const values = new Map(
        Object.entries(environment).map(([key, value]) => [windows ? key.toUpperCase() : key, value]),
    );
    const roots = {
        path: (values.get("PATH") ?? "").split(delimiter).map((part) => part.replace(/^"|"$/gu, "")),
        system: windows ? [join(values.get("SYSTEMROOT") ?? "C:\\Windows", "System32")] : [],
        programs: windows ? [values.get("PROGRAMFILES"), values.get("PROGRAMFILES(X86)")] : [],
        unix: windows ? [] : ["/bin", "/usr/bin", "/usr/local/bin"],
    };
    const localAbsolute = (path: string) => (windows ? /^[a-z]:[\\/]/iu.test(path) : isAbsolute(path));
    if (windows && !/\.(exe|com)$/iu.test(query.relative)) {
        return null;
    }
    for (const root of roots[query.location].slice(0, 128)) {
        signal.throwIfAborted();
        if (root === undefined || !localAbsolute(root)) {
            continue;
        }
        const candidate = await realpath(join(root, query.relative)).catch(() => null);
        if (candidate === null || !localAbsolute(candidate)) {
            continue;
        }
        const executable = await Promise.all([stat(candidate), access(candidate, constants.X_OK)]).then(
            ([info]) => info.isFile(),
            () => false,
        );
        signal.throwIfAborted();
        if (executable) {
            // Preserve the selected name. Some shells choose their behavior using argv[0].
            return join(root, query.relative);
        }
    }
    return null;
}
