import type { FileSearchEntry } from "@clayton/client";
import { codebuddyMessage } from "./codebuddy-transcript.ts";
import { firstOrcaPrompt, historyRecords } from "./history-records.ts";
import { foldOmpTranscriptTitle, type OmpTranscriptTitle } from "./orca/session-scanner-omp-title.ts";
import { decodeGrokTranscriptRecord } from "./orca/transcript-line-decoders-grok.ts";
import { decodeOmpTranscriptRecord } from "./orca/transcript-line-decoders-omp.ts";
import { claudeUserMessage, record, textValue } from "./transcript.ts";

export interface HistorySession extends FileSearchEntry {
    readonly project: string | null;
    readonly title: string;
}

export type ReadHistoryMetadata = (
    records: readonly Record<string, unknown>[],
    entry: FileSearchEntry,
) => { readonly project: string | null; readonly title: string | null };

export function projectLabel(project: string | null): string {
    return project?.split(/[\\/]/u).filter(Boolean).at(-1) ?? project ?? "Unknown project";
}

function promptText(content: unknown): string | null {
    const items: readonly unknown[] = Array.isArray(content) ? content : [content];
    for (const item of items) {
        const text = textValue(record(item) ? item["text"] : item)?.trim();
        if (text && !text.startsWith("<")) {
            return text;
        }
    }
    return null;
}

export function sessionDetails(reader: ReadHistoryMetadata, entry: FileSearchEntry, head: string): HistorySession {
    const { project, title } = reader(
        Array.from(historyRecords(head), ({ value }) => value),
        entry,
    );
    return { ...entry, project, title: (title ?? "Untitled session").trim().replace(/\s+/gu, " ").slice(0, 120) };
}

export const claudeHistoryMetadata: ReadHistoryMetadata = (records, entry) => {
    let project: string | null = null;
    let title: string | null = null;
    let prompt: string | null = null;
    for (const value of records) {
        if (value["type"] === "custom-title") {
            title = textValue(value["customTitle"]) ?? title;
        }
        if (value["type"] === "user" || value["type"] === "assistant") {
            project ??= textValue(value["cwd"]);
        }
        prompt ??= promptText(claudeUserMessage(value));
    }
    return { project: project ?? entry.path.split(/[\\/]/u).at(-2) ?? null, title: title ?? prompt };
};

export const codeBuddyHistoryMetadata: ReadHistoryMetadata = (records, entry) => {
    let project: string | null = null;
    let title: string | null = null;
    let generatedTitle: string | null = null;
    let prompt: string | null = null;
    for (const value of records) {
        project = textValue(value["cwd"]) ?? project;
        if (value["type"] === "summary") {
            title = textValue(value["summary"]) ?? title;
        }
        if (value["type"] === "ai-title") {
            generatedTitle = textValue(value["aiTitle"]) ?? generatedTitle;
        }
        const message = codebuddyMessage(value);
        if (message?.role === "user") {
            prompt ??= promptText(message.text);
        }
    }
    return { project: project ?? entry.path.split(/[\\/]/u).at(-2) ?? null, title: title ?? generatedTitle ?? prompt };
};

export const codexHistoryMetadata: ReadHistoryMetadata = (records) => {
    let project: string | null = null;
    let title: string | null = null;
    let prompt: string | null = null;
    for (const value of records) {
        const payload = value["payload"];
        if (!record(payload)) {
            continue;
        }
        if (value["type"] === "session_meta") {
            project ??= textValue(payload["cwd"]);
        }
        if (value["type"] === "event_msg" && payload["type"] === "user_message") {
            title ??= promptText(payload["message"]);
        }
        if (value["type"] === "response_item" && payload["type"] === "message" && payload["role"] === "user") {
            prompt ??= promptText(payload["content"]);
        }
    }
    return { project, title: title ?? prompt };
};

export const grokHistoryMetadata: ReadHistoryMetadata = (records, entry) => {
    const bucket = entry.path.split(/[\\/]/u).at(-3) ?? null;
    let project = bucket;
    if (bucket !== null) {
        try {
            project = decodeURIComponent(bucket);
        } catch {
            // Long-path buckets and malformed encodings still make useful labels.
        }
    }
    return { project, title: firstOrcaPrompt(records, decodeGrokTranscriptRecord) };
};

export const ompHistoryMetadata: ReadHistoryMetadata = (records) => {
    let project: string | null = null;
    let title: OmpTranscriptTitle | null = null;
    for (const value of records) {
        if (value["type"] === "session") {
            project ??= textValue(value["cwd"]);
        }
        title = foldOmpTranscriptTitle(title, value);
    }
    return { project, title: title?.title ?? firstOrcaPrompt(records, decodeOmpTranscriptRecord) };
};

export function groupSessions(sessions: readonly HistorySession[]) {
    const groups = new Map<string | null, HistorySession[]>();
    for (const session of sessions) {
        const group = groups.get(session.project);
        if (group === undefined) {
            groups.set(session.project, [session]);
        } else {
            group.push(session);
        }
    }
    return [...groups].map(([project, sessions]) => ({ project, label: projectLabel(project), sessions }));
}
