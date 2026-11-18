import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin as EsbuildPlugin } from "esbuild";
import type { Plugin } from "vite";

const source = fileURLToPath(new URL("../vendor/orca/src", import.meta.url));
const runtimePath = fileURLToPath(new URL("../packages/web/src/services/orca-vault-runtime.ts", import.meta.url));
const name = "virtual:clayton-orca-vault";
const runtimeName = "virtual:clayton-orca-vault-runtime";
const id = `\0${name}`;

function unsupported(names: string): string {
    return names
        .split(" ")
        .map((name) => `export const ${name} = () => runtime.unsupported(${JSON.stringify(name)});`)
        .join("\n");
}

const sqliteWorkers = unsupported(
    "captureHermesSqliteSessionViaWorker parseHermesSqliteSessionViaWorker captureOpenCodeSqliteSessionViaWorker captureOpenCode2SqliteSessionViaWorker captureZcodeSqliteSessionViaWorker parseOpenCode2SqliteSessionViaWorker parseOpenCodeSqliteSessionViaWorker parseZcodeSqliteSessionViaWorker",
);
const adapters: Readonly<Record<string, string>> = {
    "wsl-transcript-fs-access": [
        "export const WSL_TRANSCRIPT_READ_CHUNK_BYTES = 1048576;",
        "export const openTranscriptReadStream = (path, options, _scope, signal) => runtime.openTranscript(host, path, options?.start ?? 0, signal);",
        "export const wslGatedStat = (path, _scope, signal) => runtime.statTranscript(host, path, signal);",
        "export const wslGatedReadFile = (path, encoding, _scope, signal) => runtime.readTranscript(host, path, encoding, signal);",
        unsupported(
            "wslGatedAccess transcriptFileStat wslGatedLstat wslGatedReaddir openTranscriptFile readTranscriptFile closeTranscriptHandle readTranscriptSlice",
        ),
    ].join("\n"),
    "session-scanner-hermes-worker": sqliteWorkers,
    "session-scanner-opencode-sqlite-worker-spawn": sqliteWorkers,
    "node:readline": "export const createInterface = runtime.createInterface;",
    "node:string_decoder": "export const StringDecoder = runtime.StringDecoder;",
    "node:timers/promises": "export const setImmediate = runtime.yieldToEventLoop;",
    "node:async_hooks": "export const AsyncLocalStorage = runtime.ParseContext;",
    "node:path":
        "export const { basename, dirname, extname, join, isAbsolute, resolve, normalize, sep, posix, win32, parse, relative } = runtime.path;",
    "node:crypto": "export const createHash = runtime.createHash;",
    "node:stream": unsupported("pipeline"),
    "node:zlib": unsupported("createZstdDecompress"),
    "node:url": [
        'import { fileUriToFilesystemPath } from "./shared/file-links/file-uri-path.ts";',
        'export const fileURLToPath = (value) => { const path = fileUriToFilesystemPath(new URL(value)); if (path === null) throw new Error("Invalid file URL"); return path; };',
    ].join("\n"),
    "node:os": "export const homedir = () => host.home;",
    "node:fs": `${unsupported("existsSync closeSync fstatSync lstatSync openSync readSync readdirSync statSync")}\nexport const constants = {};`,
    "node:fs/promises": unsupported("lstat open opendir readdir stat"),
    "@noble/hashes/blake3": "export const blake3 = runtime.blake3;",
    "@noble/hashes/utils": "export const bytesToHex = runtime.bytesToHex;",
    "wsl-background-distro-gate": unsupported("wasWslDistroLastSeenRunningSettled"),
    "wsl-unc-access-gate": unsupported("blockedWslDistroForPath"),
    "session-scanner-opencode-sqlite-open": [
        "export const openOpenCodeDatabaseReadonly = (path) => host.openDatabase?.(path) ?? runtime.unsupported('opening a SQLite snapshot');",
        "export const readOpenCodeDatabase = ({ dbPath, read }) => { const db = openOpenCodeDatabaseReadonly(dbPath); try { return read(db); } finally { db.close(); } };",
        "export const openCodeDatabaseScanIssue = (path) => ({ kind: 'scope', path });",
    ].join("\n"),
    "stream-json/core/utils/flex-assembler.js": "export const { FlexAssembler, arrayRule, objectRule } = runtime;",
    "stream-json/core/parser.js": "export default runtime.parser;",
    "stream-chain/exec.js": "export default runtime.exec;",
    "stream-chain/defs.js": "export const none = runtime.none;",
};

const replaceHostModules: EsbuildPlugin = {
    name: "clayton-orca-vault-host",
    setup(builder) {
        builder.onLoad({ filter: /transcript-hermes-sqlite\.ts$/ }, async ({ path }) => ({
            contents: (await readFile(path, "utf8")).concat("\nexport { hermesChatMessages };"),
            loader: "ts",
            resolveDir: dirname(path),
        }));
        builder.onResolve({ filter: /^(node:|stream-json\/|stream-chain\/|@noble\/hashes\/)/ }, ({ path }) => ({
            path,
            namespace: "orca-host",
        }));
        builder.onResolve(
            {
                filter: /\/(wsl-transcript-fs-access|session-scanner-hermes-worker|session-scanner-opencode-sqlite-worker-spawn|wsl-background-distro-gate|wsl-unc-access-gate|session-scanner-opencode-sqlite-open)$/,
            },
            ({ path }) => ({ path: path.split("/").at(-1) ?? path, namespace: "orca-host" }),
        );
        builder.onLoad({ filter: /.*/, namespace: "orca-host" }, ({ path }) => {
            const contents = adapters[path];
            return contents === undefined
                ? { errors: [{ text: `Unbound Orca runtime module: ${path}` }] }
                : { contents, resolveDir: source };
        });
    },
};

async function bundleVault(): Promise<string> {
    const result = await build({
        absWorkingDir: source,
        stdin: {
            contents: [
                'export { HERMES_PROFILE_NAME } from "./shared/agent-launch/startup/hermes-profile.ts";',
                'export { listHermesSqliteSessions, parseHermesSqliteSession } from "./main/ai-vault/scanners/hermes/session-scanner-hermes-sqlite.ts";',
                'export { readHermesSchema } from "./main/ai-vault/scanners/hermes/hermes-state-db-schema.ts";',
                'export { readHermesConversation } from "./main/ai-vault/scanners/hermes/hermes-state-db-conversations.ts";',
                'export { displayedMessages, readMessageIdentities, readMessageBodies } from "./main/ai-vault/scanners/hermes/hermes-state-db-messages.ts";',
                'export { hermesChatMessages } from "./main/native-chat/transcript-history/hermes/transcript-hermes-sqlite.ts";',
                'export { listOpenCodeSqliteSessions } from "./main/ai-vault/scanners/opencode/sqlite/session-scanner-opencode-sqlite-list.ts";',
                'export { readOpenCodeTranscriptPage } from "./main/native-chat/transcript-history/opencode/transcript-opencode-sqlite-query.ts";',
                'export { splitOpenCodeSqliteCandidate } from "./shared/agent-session/lifecycle/provider-handles/opencode-sqlite-session-path.ts";',
                'export { parseAgentSessionFile } from "./main/ai-vault/parsing/session-scanner-agent-parser.ts";',
                'export { createAntigravitySessionResumeState } from "./main/ai-vault/scanners/antigravity/session-scanner-antigravity-parser.ts";',
                'export { ANTIGRAVITY_ACP_HOME, ANTIGRAVITY_HISTORY_ROOTS } from "./shared/agent-session/lifecycle/provider-handles/antigravity-session-origin.ts";',
                'export { antigravityHistoryPathForBrainDir, isAntigravityTranscriptPath } from "./main/ai-vault/scanners/antigravity/session-scanner-antigravity-paths.ts";',
                'export { createAntigravityWorkspaceResolver } from "./main/ai-vault/scanners/antigravity/session-scanner-antigravity-history.ts";',
                'export { ANTIGRAVITY_INDEX_MAX_BYTES } from "./main/ai-vault/scanners/antigravity/session-scanner-antigravity-metadata.ts";',
                'import { streamedSessionContentLines } from "./main/ai-vault/transcripts/remote-session-content-lines.ts";',
                "export const streamSessionLines = (path, signal) => streamedSessionContentLines(runtime.openTranscript(host, path, 0, signal), signal);",
                'export { devinSessionsDbPath } from "./main/ai-vault/scanners/devin/session-scanner-devin-db.ts";',
                'export { mergeCursorChatMeta } from "./main/ai-vault/parse-cache/session-scanner-sidecar-enrichment.ts";',
                'export { dedupeScannedSessions } from "./main/ai-vault/parsing/session-root-dedup.ts";',
                'export { sessionSortTime } from "./main/ai-vault/parsing/session-scanner-accumulator.ts";',
                'export { clearKimiSessionIndexCache, kimiSessionIndexPathFromStatePath } from "./main/ai-vault/scanners/kimi/session-scanner-kimi-paths.ts";',
                'export { parseJsonObject } from "./main/ai-vault/parsing/session-json-object.ts";',
                'export { aiVaultSessionLogFilePath } from "./shared/ai-vault/session-display/ai-vault-session-log-resource.ts";',
                'export { listedKiroMetadata } from "./main/ai-vault/scanners/kiro/session-scanner-kiro-parser.ts";',
                'export { AI_VAULT_AGENT_SOURCES } from "./main/ai-vault/discovery/session-scanner-agent-sources.ts";',
                'export { isDiscoverableSessionFile } from "./main/ai-vault/discovery/session-file-discovery.ts";',
            ].join("\n"),
            resolveDir: source,
        },
        bundle: true,
        platform: "browser",
        format: "iife",
        globalName: "orcaVault",
        define: {
            "process.platform": "orcaPlatform",
            "process.env": "{}",
            setTimeout: "runtime.setOrcaTimeout",
            clearTimeout: "runtime.clearOrcaTimeout",
        },
        banner: {
            js: "export function instantiateOrcaVault(host, runtime) { const Buffer = runtime.Buffer; const orcaPlatform = host.platform;",
        },
        footer: { js: "return orcaVault;\n}" },
        plugins: [replaceHostModules],
        write: false,
        minify: true,
    });
    const bundled = result.outputFiles[0];
    if (bundled === undefined) {
        throw new Error("Orca Vault build did not emit a browser module.");
    }
    return bundled.text;
}

export function orcaVaultBrowser(): Plugin {
    let production = false;
    return {
        name: "clayton-orca-vault-browser",
        configResolved: (config) => {
            production = config.command === "build";
        },
        resolveId: (source) => {
            if (source === name) {
                return id;
            }
            return source === runtimeName ? runtimePath : undefined;
        },
        async load(source) {
            if (source !== id) {
                return;
            }
            const bundle = await bundleVault();
            const runtime = `import * as runtime from "${runtimeName}";\n`;
            if (!production) {
                return `${runtime + bundle}\nexport async function createOrcaVault(host) { return instantiateOrcaVault(host, runtime); }`;
            }
            // esbuild has already linked the pinned source. Emit that module as an asset so Vite
            // does not need to re-analyze the entire runtime factory in its own optimizer.
            const asset = this.emitFile({ type: "asset", name: "orca-vault.mjs", source: bundle });
            return `${runtime}export async function createOrcaVault(host) { const { instantiateOrcaVault } = await import(/* @vite-ignore */ import.meta.ROLLUP_FILE_URL_${asset}); return instantiateOrcaVault(host, runtime); }`;
        },
    };
}
