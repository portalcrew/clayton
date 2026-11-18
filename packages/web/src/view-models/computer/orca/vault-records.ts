// Record projections from stablyai/orca at 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
// src/main/ai-vault/scanners/session-scanner-graph-parsers.ts and
// the cursor, copilot and droid scanner modules. Session accounting stays in Orca.
import { asRecord, extractString } from "./transcript-record.ts";

type VaultMessage = {
    readonly role: "user" | "assistant";
    readonly content: unknown;
};

interface VaultRecord {
    readonly message?: VaultMessage;
    readonly project?: string | null;
    readonly title?: string | null;
}

export type VaultRecordReader = (record: Record<string, unknown>) => VaultRecord;

function message(role: unknown, content: unknown): VaultRecord {
    return role === "user" || role === "assistant" ? { message: { role, content } } : {};
}

export const graphRecord: VaultRecordReader = (record) => {
    if (record["type"] === "session") {
        return { project: extractString(record["cwd"]) };
    }
    if (record["type"] !== "message") {
        return {};
    }
    const entry = asRecord(record["message"]);
    return message(entry?.["role"], entry?.["content"]);
};

export const cursorRecord: VaultRecordReader = (record) =>
    message(record["role"], asRecord(record["message"])?.["content"] ?? record["content"]);

export const copilotRecord: VaultRecordReader = (record) => {
    const data = asRecord(record["data"]);
    if (record["type"] === "session.start") {
        const context = asRecord(data?.["context"]);
        return { project: extractString(context?.["cwd"]) ?? extractString(context?.["gitRoot"]) };
    }
    if (record["type"] === "user.message") {
        // transformedContent also contains injected context; prefer the prompt.
        return message("user", extractString(data?.["content"]) ?? extractString(data?.["transformedContent"]));
    }
    if (record["type"] === "assistant.message") {
        return message("assistant", extractString(data?.["content"]));
    }
    return {};
};

export const droidRecord: VaultRecordReader = (record) => {
    if (record["type"] === "session_start") {
        return { project: extractString(record["cwd"]), title: extractString(record["title"]) };
    }
    if (record["type"] === "system") {
        return { project: extractString(record["cwd"]) };
    }
    if (record["type"] === "completion") {
        return message("assistant", extractString(record["finalText"]));
    }
    if (record["type"] === "message") {
        const entry = asRecord(record["message"]);
        return message(
            extractString(record["role"]) ?? extractString(entry?.["role"]),
            extractString(record["text"]) ?? entry?.["content"],
        );
    }
    return {};
};
