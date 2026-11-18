import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import {
    encodeBase64Url,
    FILE_CHUNK_BYTES,
    type FileRequest,
    type FileResult,
    type HistoryEntry,
    historyRootsSchema,
} from "@clayton/client";
import * as v from "valibot";

export type HistoryRequest = Extract<FileRequest, { operation: "history-list" | "history-read" }>;

const limit = 200;
const scanLimit = 4000;
const unavailable = {
    kind: "error",
    code: "history_unavailable",
    message: "The session history is unavailable.",
} as const;

const historyPart = v.pipe(v.string(), v.regex(/^[a-zA-Z0-9_-]{1,80}$/u));
const configuredRootSchema = v.object({
    path: v.pipe(v.string(), v.check(isAbsolute)),
    folders: v.optional(v.pipe(v.array(historyPart), v.maxLength(8))),
    depth: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(4))),
    prefix: v.optional(historyPart),
});
export interface HistoryRoot {
    readonly path: string;
    readonly folders: readonly string[];
    readonly depth: number;
    readonly prefix: string;
}

export async function discoverHistoryRoots(
    environment: Readonly<Record<string, string>>,
    signal: AbortSignal,
): Promise<ReadonlyMap<string, HistoryRoot>> {
    const override = environment["CLAYTON_AGENT_HISTORY"];
    if (override !== undefined) {
        return configuredHistoryRoots(override);
    }
    const home = homedir();
    const claude = environment["CLAUDE_CONFIG_DIR"] || join(home, ".claude");
    const codex = environment["CODEX_HOME"] || join(home, ".codex");
    const candidates: readonly (readonly [string, HistoryRoot])[] = [
        ["claude", { path: join(claude, "projects"), folders: [], depth: 1, prefix: "" }],
        ["codex", { path: codex, folders: ["sessions", "archived_sessions"], depth: 4, prefix: "rollout-" }],
    ];
    const roots = new Map<string, HistoryRoot>();
    for (const [id, candidate] of candidates) {
        signal.throwIfAborted();
        if (!isAbsolute(candidate.path)) {
            continue;
        }
        const folders = candidate.folders.length === 0 ? [""] : candidate.folders;
        const exists = await Promise.all(
            folders.map((folder) =>
                lstat(join(candidate.path, folder)).then(
                    (entry) => entry.isDirectory(),
                    () => false,
                ),
            ),
        );
        if (exists.some(Boolean)) {
            roots.set(id, candidate);
        }
    }
    signal.throwIfAborted();
    return roots;
}

function configuredHistoryRoots(setting: string | undefined): ReadonlyMap<string, HistoryRoot> {
    const roots = new Map<string, HistoryRoot>();
    if (setting === undefined) {
        return roots;
    }
    try {
        const value: unknown = JSON.parse(setting);
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            return roots;
        }
        const ids = v.safeParse(historyRootsSchema, Object.keys(value));
        if (ids.success) {
            for (const id of ids.output) {
                const path: unknown = Reflect.get(value, id);
                const parsed = v.safeParse(configuredRootSchema, typeof path === "string" ? { path } : path);
                if (parsed.success) {
                    const { path, folders = [], depth = 1, prefix = "" } = parsed.output;
                    roots.set(id, { path, folders, depth, prefix });
                }
            }
        }
    } catch {
        // Invalid configuration enables no access.
    }
    return roots;
}

function transcriptName(name: string): boolean {
    return name.toLowerCase().endsWith(".jsonl") && !/[\\/\0:]/u.test(name) && name.length <= 255;
}

function allowedFolder(config: HistoryRoot, parts: readonly string[]): boolean {
    return parts.length <= config.depth && (config.folders.length === 0 || config.folders.includes(parts[0] ?? ""));
}

function sessionFile(config: HistoryRoot, parts: readonly string[]): boolean {
    const name = parts.at(-1) ?? "";
    return allowedFolder(config, parts.slice(0, -1)) && transcriptName(name) && name.startsWith(config.prefix);
}

async function catalog(root: string, config: HistoryRoot, signal: AbortSignal): Promise<FileResult> {
    const sessions: HistoryEntry[] = [];
    let remaining = scanLimit;
    const scan = async (directory: string, parent: readonly string[]): Promise<void> => {
        const folder = await opendir(directory);
        try {
            while (remaining > 0) {
                signal.throwIfAborted();
                const entry = await folder.read();
                if (entry === null) {
                    break;
                }
                remaining -= 1;
                const target = join(directory, entry.name);
                const parts = [...parent, entry.name];
                if (
                    entry.isDirectory() &&
                    allowedFolder(config, parts) &&
                    entry.name.length <= 255 &&
                    !/[\\/\0:]/u.test(entry.name)
                ) {
                    const directoryPath = await realpath(target).catch(() => null);
                    if (directoryPath === target) {
                        await scan(directoryPath, parts).catch(() => signal.throwIfAborted());
                    }
                } else if (entry.isFile() && sessionFile(config, parts)) {
                    const metadata = await lstat(target).catch(() => null);
                    if (metadata?.isFile()) {
                        sessions.push({ parts, modified: metadata.mtimeMs });
                    }
                }
            }
        } finally {
            await folder.close();
        }
    };
    await scan(root, []);
    signal.throwIfAborted();
    sessions.sort((a, b) => b.modified - a.modified || a.parts.join("/").localeCompare(b.parts.join("/")));
    return {
        kind: "history-index",
        sessions: sessions.slice(0, limit),
        truncated: remaining === 0 || sessions.length > limit,
    };
}

export async function readSessionHistory(
    roots: ReadonlyMap<string, HistoryRoot>,
    request: HistoryRequest,
    signal: AbortSignal,
): Promise<FileResult> {
    const configured = roots.get(request.root);
    if (!configured) {
        return unavailable;
    }
    try {
        signal.throwIfAborted();
        const root = await realpath(configured.path);
        if (request.operation === "history-list") {
            return await catalog(root, configured, signal);
        }
        if (!sessionFile(configured, request.parts)) {
            return unavailable;
        }
        const candidate = join(root, ...request.parts);
        const file = await realpath(candidate);
        const within = relative(root, file);
        if (
            file !== candidate ||
            !within ||
            within === ".." ||
            within.startsWith(`..${sep}`) ||
            isAbsolute(within) ||
            !transcriptName(file.split(sep).at(-1) ?? "")
        ) {
            return unavailable;
        }
        if (!(await lstat(file)).isFile()) {
            return unavailable;
        }
        signal.throwIfAborted();
        const handle = await open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
        try {
            const metadata = await handle.stat();
            if (!metadata.isFile()) {
                return unavailable;
            }
            const end = Math.min(request.before ?? metadata.size, metadata.size);
            const from = Math.max(0, end - FILE_CHUNK_BYTES);
            const start = Math.max(0, from - 1);
            const bytes = Buffer.alloc(end - start);
            const { bytesRead } = await handle.read(bytes, 0, bytes.length, start);
            signal.throwIfAborted();
            // Begin on a record boundary and let the preceding page end at that same byte.
            const firstNewline = from === 0 ? -1 : bytes.subarray(0, bytesRead).indexOf(10);
            if (from > 0 && firstNewline < 0) {
                return { kind: "history-page", offset: from, data: "" };
            }
            const first = firstNewline + 1;
            return {
                kind: "history-page",
                offset: start + first,
                data: encodeBase64Url(bytes.subarray(first, bytesRead)),
            };
        } finally {
            await handle.close();
        }
    } catch {
        return unavailable;
    }
}
