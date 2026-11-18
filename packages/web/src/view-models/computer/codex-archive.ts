import { ClaytonError, FILE_CHUNK_BYTES, type FileClient, MAX_FILE_BYTES } from "@clayton/client";
import { decodeCodexTranscript } from "./codex-transcript.ts";
import { type DiscoverHistoryFiles, orcaHistoryFiles } from "./history-discovery.ts";
import { documentHistoryPage, readHistoryFile } from "./history-orca-files.ts";
import { codexHistoryMetadata, type HistorySession, sessionDetails } from "./history-session.ts";

const archiveSuffix = ".jsonl.zst";
const discoverRollouts = orcaHistoryFiles("codex", {
    depth: 3,
    prefix: "rollout-",
    additionalCodexSessionsDir: ".codex/archived_sessions",
});

export const discoverCodexHistory: DiscoverHistoryFiles = async (files, home, signal) => {
    const { entries, truncated } = await discoverRollouts(files, home, signal);
    const paths = new Set(entries.map(({ path }) => path));
    return {
        entries: entries.filter(({ path }) => !path.endsWith(archiveSuffix) || !paths.has(path.slice(0, -4))),
        truncated,
    };
};

async function readArchive(files: FileClient, path: string, signal: AbortSignal, purpose: "head" | "conversation") {
    const { Decompress } = await import("fzstd");
    signal.throwIfAborted();
    const decoder = new TextDecoder();
    const text: string[] = [];
    const limit = purpose === "head" ? FILE_CHUNK_BYTES : MAX_FILE_BYTES;
    const headComplete = Symbol("archive head read");
    let total = 0;
    const inflater = new Decompress((chunk) => {
        const remaining = limit - total;
        if (purpose === "conversation" && chunk.byteLength > remaining) {
            throw new ClaytonError("file_too_large", "The decompressed Codex archive is too large.");
        }
        text.push(decoder.decode(chunk.subarray(0, remaining), { stream: true }));
        total += Math.min(chunk.byteLength, remaining);
        if (purpose === "head" && total === limit) {
            throw headComplete;
        }
    });
    const inflate = (bytes: Uint8Array, final = false) => {
        try {
            inflater.push(bytes, final);
        } catch (error) {
            if (error === headComplete || error instanceof ClaytonError) {
                throw error;
            }
            throw new ClaytonError("file_integrity_failed", "Could not decompress the Codex archive.", {
                cause: error,
            });
        }
    };
    try {
        for await (const bytes of readHistoryFile(files, path, signal)) {
            signal.throwIfAborted();
            inflate(bytes);
        }
        signal.throwIfAborted();
        inflate(new Uint8Array(), true);
    } catch (error) {
        if (error !== headComplete) {
            throw error;
        }
    }
    return text.join("") + decoder.decode();
}

export const codexArchive = {
    matches: (path: string) => path.endsWith(archiveSuffix),
    readHead: (files: FileClient, path: string, signal: AbortSignal) => readArchive(files, path, signal, "head"),
    async readPage(files: FileClient, session: HistorySession, before: number, caller: AbortSignal) {
        const signal = AbortSignal.any([caller, AbortSignal.timeout(30_000)]);
        const text = await readArchive(files, session.path, signal, "conversation");
        const rows = decodeCodexTranscript(text, 0);
        signal.throwIfAborted();
        return {
            ...documentHistoryPage(rows, before),
            session: sessionDetails(codexHistoryMetadata, session, text.slice(0, FILE_CHUNK_BYTES)),
        };
    },
};
