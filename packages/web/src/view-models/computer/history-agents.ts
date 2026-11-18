import type { FileClient } from "@clayton/client";
import { decodeCodeBuddyTranscript } from "./codebuddy-transcript.ts";
import { codexArchive, discoverCodexHistory } from "./codex-archive.ts";
import { decodeCodexTranscript } from "./codex-transcript.ts";
import { antigravityHistory } from "./history-antigravity.ts";
import { devinHistory } from "./history-devin.ts";
import { type DiscoverHistoryFiles, localHistoryFiles, orcaHistoryFiles } from "./history-discovery.ts";
import { hermesHistory, zcodeHistory } from "./history-native-sqlite.ts";
import {
    listOpenCode2History,
    listOpenCodeHistory,
    readOpenCode2History,
    readOpenCodeHistory,
} from "./history-opencode.ts";
import { decodeCopilotHistory, enrichCopilotHistory, vaultDocumentHistory } from "./history-orca-files.ts";
import type { DecodeHistoryPage } from "./history-pagination.ts";
import {
    type DecodeRecord,
    decodeGrokTranscriptRecord,
    decodeOmpTranscriptRecord,
    historyRecords,
} from "./history-records.ts";
import {
    claudeHistoryMetadata,
    codeBuddyHistoryMetadata,
    codexHistoryMetadata,
    grokHistoryMetadata,
    type HistorySession,
    ompHistoryMetadata,
    type ReadHistoryMetadata,
} from "./history-session.ts";
import { vaultHistory } from "./history-vault.ts";
import { isOmpSessionFile } from "./orca/omp-session-path.ts";
import { cursorRecord, droidRecord, graphRecord } from "./orca/vault-records.ts";
import { decodeClaudeTranscript, historyRow, type TranscriptRow } from "./transcript.ts";

export type HistoryAgent = FileHistoryAgent | PagedHistoryAgent;

type ReadHistoryPage = (
    files: FileClient,
    session: HistorySession,
    before: number,
    signal: AbortSignal,
) => Promise<{
    readonly rows: readonly TranscriptRow[];
    readonly offset: number;
    readonly session?: HistorySession;
}>;

interface PagedHistoryAgent {
    readonly label: string;
    readonly paged: {
        readonly supports: (files: FileClient) => boolean;
        readonly list: (
            files: FileClient,
            home: string,
            signal: AbortSignal,
        ) => Promise<{ readonly sessions: readonly HistorySession[]; readonly truncated: boolean }>;
        readonly readPage: ReadHistoryPage;
    };
}

interface FileHistoryAgent {
    readonly label: string;
    readonly decode: DecodeHistoryPage;
    readonly archive?: {
        readonly matches: (path: string) => boolean;
        readonly readHead: (files: FileClient, path: string, signal: AbortSignal) => Promise<string>;
        readonly readPage: ReadHistoryPage;
    };
    readonly enrichTitle?: (session: HistorySession, text: string, signal: AbortSignal) => Promise<HistorySession>;
    readonly metadata: ReadHistoryMetadata;
    readonly discover: DiscoverHistoryFiles;
}

type HistoryReader =
    | { readonly kind: "page"; readonly readPage: ReadHistoryPage }
    | { readonly kind: "window"; readonly decode: DecodeHistoryPage };

export function selectHistoryReader(agent: HistoryAgent, path: string): HistoryReader {
    if ("paged" in agent) {
        return { kind: "page", readPage: agent.paged.readPage };
    }
    return agent.archive?.matches(path)
        ? { kind: "page", readPage: agent.archive.readPage }
        : { kind: "window", decode: agent.decode };
}

function orcaPage(decoder: DecodeRecord) {
    return (text: string, offset: number): readonly TranscriptRow[] => {
        const rows: TranscriptRow[] = [];
        for (const { index, value } of historyRecords(text)) {
            const id = `${offset}:${index}`;
            const message = decoder(value, id);
            if (message !== null) {
                rows.push(historyRow(message, id));
            }
        }
        return rows;
    };
}

const grokTranscriptFile = "chat_history.jsonl";

const messageGraph = vaultHistory(graphRecord);

export const historyAgents = {
    codex: {
        label: "Codex",
        decode: decodeCodexTranscript,
        metadata: codexHistoryMetadata,
        archive: codexArchive,
        discover: discoverCodexHistory,
    },
    claude: {
        label: "Claude Code",
        decode: decodeClaudeTranscript,
        metadata: claudeHistoryMetadata,
        discover: orcaHistoryFiles("claude", { depth: 1 }),
    },
    openclaude: {
        label: "OpenClaude",
        decode: decodeClaudeTranscript,
        metadata: claudeHistoryMetadata,
        discover: orcaHistoryFiles("claude", { depth: 1, claudeProjectsDir: ".openclaude/projects" }),
    },
    codebuddy: {
        label: "CodeBuddy",
        decode: decodeCodeBuddyTranscript,
        metadata: codeBuddyHistoryMetadata,
        discover: orcaHistoryFiles("codebuddy", { depth: 1 }),
    },
    grok: {
        label: "Grok Build",
        decode: orcaPage(decodeGrokTranscriptRecord),
        metadata: grokHistoryMetadata,
        discover: localHistoryFiles({
            path: ".grok/sessions",
            depth: 2,
            prefix: grokTranscriptFile,
            includes: ({ name }) => name === grokTranscriptFile,
        }),
    },
    omp: {
        label: "Oh My Pi",
        decode: orcaPage(decodeOmpTranscriptRecord),
        metadata: ompHistoryMetadata,
        discover: localHistoryFiles(
            { path: ".omp/agent/sessions", depth: 1, includes: ({ path }) => isOmpSessionFile(path) },
            {
                path: ".omp/profiles",
                depth: 4,
                includes: ({ path }) => {
                    const parts = path.split(/[\\/]/u);
                    return (
                        parts.at(-3) === "sessions" &&
                        parts.at(-4) === "agent" &&
                        parts.at(-6) === "profiles" &&
                        isOmpSessionFile(path)
                    );
                },
            },
        ),
    },
    pi: {
        label: "Pi",
        ...messageGraph,
        discover: orcaHistoryFiles("pi", { depth: 1, includes: ({ path }) => isOmpSessionFile(path) }),
    },
    "prime-agent": {
        label: "Prime Agent",
        ...messageGraph,
        discover: orcaHistoryFiles("prime-agent", { depth: 2 }),
    },
    openclaw: {
        label: "OpenClaw",
        ...messageGraph,
        discover: orcaHistoryFiles("openclaw", { depth: 3 }),
    },
    qoder: {
        label: "Qoder",
        decode: decodeClaudeTranscript,
        metadata: claudeHistoryMetadata,
        discover: orcaHistoryFiles("qoder", { depth: 1 }),
    },
    copilot: {
        label: "GitHub Copilot",
        decode: decodeCopilotHistory,
        enrichTitle: enrichCopilotHistory,
        metadata: (_, entry) => ({ project: entry.path.split(/[\\\\/]/u).at(-2) ?? null, title: null }),
        discover: orcaHistoryFiles("copilot", {
            depth: 1,
            prefix: "events.jsonl",
            includes: ({ name }) => name === "events.jsonl",
        }),
    },
    cursor: {
        label: "Cursor",
        ...vaultHistory(cursorRecord),
        discover: orcaHistoryFiles("cursor", { depth: 3 }),
    },
    opencode: {
        label: "OpenCode",
        paged: { supports: (files) => files.canReadSqlite(), list: listOpenCodeHistory, readPage: readOpenCodeHistory },
    },
    opencode2: {
        label: "OpenCode 2",
        paged: {
            supports: (files) => files.canReadSqlite(),
            list: listOpenCode2History,
            readPage: readOpenCode2History,
        },
    },
    gemini: {
        label: "Gemini",
        paged: vaultDocumentHistory("gemini", {
            depth: 2,
            prefix: "session-",
            includes: ({ path }) => path.split(/[\\\\/]/u).at(-2) === "chats",
        }),
    },
    antigravity: { label: "Antigravity", paged: antigravityHistory },
    hermes: { label: "Hermes", paged: hermesHistory },
    zcode: { label: "ZCode", paged: zcodeHistory },
    devin: { label: "Devin", paged: devinHistory },
    jcode: { label: "Jcode", paged: vaultDocumentHistory("jcode", { depth: 0, prefix: "session_" }) },
    rovo: { label: "Rovo Dev", paged: vaultDocumentHistory("rovo", { depth: 1, prefix: "metadata.json" }) },
    cline: { label: "Cline", paged: vaultDocumentHistory("cline", { depth: 1 }) },
    muse: { label: "Muse", paged: vaultDocumentHistory("muse", { depth: 4, prefix: "session.jsonl" }) },
    kimi: {
        label: "Kimi",
        paged: vaultDocumentHistory("kimi", {
            depth: 2,
            prefix: "state.json",
            includes: ({ path }) => {
                const segments = path.split(/[\\\\/]/u);
                return segments.at(-4) === "sessions" && segments.at(-5) === ".kimi-code";
            },
        }),
    },
    kiro: { label: "Kiro", paged: vaultDocumentHistory("kiro", { depth: 0 }) },
    droid: {
        label: "Droid",
        ...vaultHistory(droidRecord),
        discover: orcaHistoryFiles("droid", { depth: 2 }),
    },
} satisfies Readonly<Record<string, HistoryAgent>>;

export type HistoryAgentId = keyof typeof historyAgents;

function isHistoryAgent(id: string): id is HistoryAgentId {
    return Object.hasOwn(historyAgents, id);
}

export const historyAgentOptions = Object.keys(historyAgents)
    .filter(isHistoryAgent)
    .map((id) => ({
        id,
        label: historyAgents[id].label,
    }));
