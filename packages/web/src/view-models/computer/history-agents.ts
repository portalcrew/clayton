import type { FileClient, FileSearchEntry } from "@clayton/client";
import { decodeCodeBuddyTranscript } from "./codebuddy-transcript.ts";
import { decodeCodexTranscript } from "./codex-transcript.ts";
import { listOpenCodeHistory, readOpenCodeHistory } from "./history-opencode.ts";
import { type DecodeRecord, historyRecords } from "./history-records.ts";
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
import { decodeGrokTranscriptRecord } from "./orca/transcript-line-decoders-grok.ts";
import { decodeOmpTranscriptRecord } from "./orca/transcript-line-decoders-omp.ts";
import { copilotRecord, cursorRecord, droidRecord, graphRecord } from "./orca/vault-records.ts";
import { decodeClaudeTranscript, historyRow, type TranscriptRow } from "./transcript.ts";

interface HistoryLocation {
    readonly path: string;
    readonly depth: number;
    readonly prefix?: string;
    readonly includes?: (entry: FileSearchEntry) => boolean;
}

export type HistoryAgent = FileHistoryAgent | DatabaseHistoryAgent;

interface DatabaseHistoryAgent {
    readonly label: string;
    readonly database: {
        readonly list: (
            files: FileClient,
            home: string,
            signal: AbortSignal,
        ) => Promise<{ readonly sessions: readonly HistorySession[]; readonly truncated: boolean }>;
        readonly readPage: (
            files: FileClient,
            session: HistorySession,
            before: number,
            signal: AbortSignal,
        ) => Promise<{ readonly rows: readonly TranscriptRow[]; readonly offset: number }>;
    };
}

interface FileHistoryAgent {
    readonly label: string;
    readonly decode: (text: string, offset: number) => readonly TranscriptRow[];
    readonly metadata: ReadHistoryMetadata;
    readonly locations: readonly HistoryLocation[];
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
        locations: [
            { path: ".codex/sessions", depth: 3, prefix: "rollout-" },
            { path: ".codex/archived_sessions", depth: 0, prefix: "rollout-" },
        ],
    },
    claude: {
        label: "Claude Code",
        decode: decodeClaudeTranscript,
        metadata: claudeHistoryMetadata,
        locations: [{ path: ".claude/projects", depth: 1 }],
    },
    openclaude: {
        label: "OpenClaude",
        decode: decodeClaudeTranscript,
        metadata: claudeHistoryMetadata,
        locations: [{ path: ".openclaude/projects", depth: 1 }],
    },
    codebuddy: {
        label: "CodeBuddy",
        decode: decodeCodeBuddyTranscript,
        metadata: codeBuddyHistoryMetadata,
        locations: [{ path: ".codebuddy/projects", depth: 1 }],
    },
    grok: {
        label: "Grok Build",
        decode: orcaPage(decodeGrokTranscriptRecord),
        metadata: grokHistoryMetadata,
        locations: [
            {
                path: ".grok/sessions",
                depth: 2,
                prefix: grokTranscriptFile,
                includes: ({ name }) => name === grokTranscriptFile,
            },
        ],
    },
    omp: {
        label: "Oh My Pi",
        decode: orcaPage(decodeOmpTranscriptRecord),
        metadata: ompHistoryMetadata,
        locations: [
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
        ],
    },
    pi: {
        label: "Pi",
        ...messageGraph,
        locations: [{ path: ".pi/agent/sessions", depth: 1, includes: ({ path }) => isOmpSessionFile(path) }],
    },
    "prime-agent": {
        label: "Prime Agent",
        ...messageGraph,
        locations: [{ path: ".prime/agent/sessions", depth: 2 }],
    },
    openclaw: {
        label: "OpenClaw",
        ...messageGraph,
        locations: [".openclaw/agents", ".clawdbot/agents"].map((path) => ({
            path,
            depth: 2,
            includes: (entry: FileSearchEntry) => entry.path.split(/[\\/]/u).at(-2) === "sessions",
        })),
    },
    qoder: {
        label: "Qoder",
        decode: decodeClaudeTranscript,
        metadata: claudeHistoryMetadata,
        locations: [{ path: ".qoder/projects", depth: 1 }],
    },
    copilot: {
        label: "GitHub Copilot",
        ...vaultHistory(copilotRecord),
        locations: [{ path: ".copilot/session-state", depth: 1, includes: ({ name }) => name === "events.jsonl" }],
    },
    cursor: {
        label: "Cursor",
        ...vaultHistory(cursorRecord),
        locations: [
            {
                path: ".cursor/projects",
                depth: 3,
                includes: ({ path }) => path.split(/[\\/]/u).includes("agent-transcripts"),
            },
        ],
    },
    opencode: { label: "OpenCode", database: { list: listOpenCodeHistory, readPage: readOpenCodeHistory } },
    droid: {
        label: "Droid",
        ...vaultHistory(droidRecord),
        locations: [
            { path: ".factory/sessions", depth: 2 },
            { path: ".factory/projects", depth: 2 },
        ],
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
