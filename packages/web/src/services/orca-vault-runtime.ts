import portablePath from "path-browserify";
import { Buffer } from "./orca-browser-crypto.ts";

export { blake3 } from "@noble/hashes/blake3.js";
export { bytesToHex } from "@noble/hashes/utils.js";
export { none } from "stream-chain/defs.js";
export { default as exec } from "stream-chain/exec.js";
export { default as parser } from "stream-json/core/parser.js";
export { arrayRule, FlexAssembler, objectRule } from "stream-json/core/utils/flex-assembler.js";
export { createHash } from "./orca-browser-crypto.ts";
export { Buffer };

interface OrcaFileStats {
    readonly ctimeMs: number;
    readonly mtimeMs: number;
    readonly size: number;
}

export type OrcaSqliteValue = import("sql.js").SqlValue;
type OrcaSqliteRow = Record<string, OrcaSqliteValue>;

export interface OrcaSqliteDatabase {
    readonly close: () => void;
    readonly prepare: (sql: string) => {
        readonly all: (...params: OrcaSqliteValue[]) => readonly OrcaSqliteRow[];
        readonly get: (...params: OrcaSqliteValue[]) => OrcaSqliteRow | undefined;
        readonly iterate: (...params: OrcaSqliteValue[]) => Iterable<OrcaSqliteRow>;
    };
}

export interface OrcaFileHost {
    readonly home: string;
    readonly platform: "linux" | "win32";
    readonly openDatabase?: (path: string) => OrcaSqliteDatabase;
    readonly read: (path: string, signal: AbortSignal) => AsyncIterable<Uint8Array>;
    readonly stat?: (path: string, signal: AbortSignal) => Promise<OrcaFileStats>;
}

export function unsupported(operation: string): never {
    throw new Error(`Orca browser history does not support ${operation}`);
}

export function statTranscript(host: OrcaFileHost, path: string, signal = new AbortController().signal) {
    return host.stat?.(path, signal) ?? unsupported("file metadata");
}

export function openTranscript(host: OrcaFileHost, path: string, start = 0, caller?: AbortSignal) {
    const controller = new AbortController();
    const signal = caller === undefined ? controller.signal : AbortSignal.any([caller, controller.signal]);
    const errorListeners = new Set<(error: unknown) => void>();
    return {
        destroy: () => controller.abort(),
        on: (_event: "error", callback: (error: unknown) => void) => errorListeners.add(callback),
        off: (_event: "error", callback: (error: unknown) => void) => errorListeners.delete(callback),
        async *[Symbol.asyncIterator]() {
            if (start !== 0) {
                unsupported("a nonzero stream start");
            }
            try {
                for await (const bytes of host.read(path, signal)) {
                    yield Buffer.from(bytes);
                }
            } catch (error) {
                for (const listener of errorListeners) {
                    listener(error);
                }
                throw error;
            }
        },
    };
}

export async function readTranscript(host: OrcaFileHost, path: string, encoding?: string, signal?: AbortSignal) {
    const chunks: Buffer[] = [];
    for await (const bytes of openTranscript(host, path, 0, signal)) {
        chunks.push(bytes);
    }
    const result = Buffer.concat(chunks);
    return encoding === "utf8" || encoding === "utf-8" ? result.toString("utf8") : result;
}

export class StringDecoder {
    readonly #decoder = new TextDecoder();

    write(bytes: Uint8Array): string {
        return this.#decoder.decode(bytes, { stream: true });
    }

    end(bytes?: Uint8Array): string {
        return (bytes === undefined ? "" : this.write(bytes)) + this.#decoder.decode();
    }
}

export function createInterface({ input }: { readonly input: ReturnType<typeof openTranscript> }) {
    return {
        close: input.destroy,
        async *[Symbol.asyncIterator]() {
            const decoder = new StringDecoder();
            let pending = "";
            for await (const bytes of input) {
                const lines = (pending + decoder.write(bytes)).split("\n");
                pending = lines.pop() ?? "";
                for (const line of lines) {
                    yield line.endsWith("\r") ? line.slice(0, -1) : line;
                }
            }
            pending += decoder.end();
            if (pending.length > 0) {
                yield pending;
            }
        },
    };
}

export const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

// Browser timer handles are numbers and do not keep a Node process open.
export function setOrcaTimeout(callback: () => void, delay: number) {
    const handle = setTimeout(callback, delay);
    return { unref: () => undefined, cancel: () => clearTimeout(handle) };
}

export function clearOrcaTimeout(timer: ReturnType<typeof setOrcaTimeout>) {
    timer.cancel();
}

// The bundle creates its contexts anew for each parser invocation.
export class ParseContext<T> {
    #value: T | undefined;

    getStore(): T | undefined {
        return this.#value;
    }

    run<Result>(value: T, action: () => Result): Result {
        const previous = this.#value;
        this.#value = value;
        try {
            const result = action();
            if (result instanceof Promise) {
                void result.then(
                    () => {
                        this.#value = previous;
                    },
                    () => {
                        this.#value = previous;
                    },
                );
            } else {
                this.#value = previous;
            }
            return result;
        } catch (cause) {
            this.#value = previous;
            throw cause;
        }
    }
}

// File reads carry their original path. Use a separator-independent view when Orca inspects a filename.
const normalized = (value: string): string => value.replaceAll("\\", "/");
export const path = {
    ...portablePath,
    basename: (value: string, suffix?: string) => portablePath.basename(normalized(value), suffix),
    dirname: (value: string) => portablePath.dirname(normalized(value)),
    extname: (value: string) => portablePath.extname(normalized(value)),
    join: (...parts: string[]) => {
        const first = parts.find(Boolean);
        const path = portablePath.join(...parts.map(normalized));
        return first !== undefined && normalized(first).startsWith("//") ? `/${path}` : path;
    },
    resolve: (...parts: string[]) => {
        const path = parts.map(normalized).join("/");
        return /^[a-z]:\//iu.test(path) ? portablePath.normalize(path) : portablePath.resolve("/", path);
    },
    relative: (from: string, to: string) =>
        portablePath.relative(portablePath.resolve("/", normalized(from)), portablePath.resolve("/", normalized(to))),
    win32: portablePath,
};
