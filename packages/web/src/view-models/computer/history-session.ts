import type { FileSearchEntry } from "@clayton/client";
import { codebuddyMessage } from "./codebuddy-transcript.ts";
import { claudeUserMessage, record, textValue } from "./transcript.ts";

export interface HistorySession extends FileSearchEntry {
    readonly project: string | null;
    readonly title: string;
}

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

export function sessionDetails(
    agent: "claude" | "codex" | "codebuddy",
    entry: FileSearchEntry,
    head: string,
): HistorySession {
    let project: string | null = null;
    let prompt: string | null = null;
    let title: string | null = null;
    let generatedTitle: string | null = null;
    for (const line of head.split("\n")) {
        let value: unknown;
        try {
            value = JSON.parse(line);
        } catch {
            continue;
        }
        if (!record(value)) {
            continue;
        }
        const payload = value["payload"];
        if (agent === "claude") {
            if (value["type"] === "custom-title") {
                title = textValue(value["customTitle"]) ?? title;
            }
            if (value["type"] === "user" || value["type"] === "assistant") {
                project ??= textValue(value["cwd"]);
            }
            const content = claudeUserMessage(value);
            if (content !== undefined) {
                prompt ??= promptText(content);
            }
        } else if (agent === "codebuddy") {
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
        } else if (record(payload)) {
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
    }
    const fallback = agent !== "codex" ? entry.path.split(/[\\/]/u).at(-2) : undefined;
    return {
        ...entry,
        project: project ?? fallback ?? null,
        title: (title ?? generatedTitle ?? prompt ?? "Untitled session").trim().replace(/\s+/gu, " ").slice(0, 120),
    };
}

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
