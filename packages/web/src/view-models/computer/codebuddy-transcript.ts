import { record, type TranscriptRow, textValue } from "./transcript.ts";

// Text extraction adapted from stablyai/orca's CodeBuddy session scanner at 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
function codebuddyContentText(content: unknown): string | null {
    if (typeof content === "string") {
        return textValue(content);
    }
    if (!Array.isArray(content)) {
        return null;
    }
    const parts = content.flatMap((block: unknown) => {
        if (!record(block) || !["input_text", "output_text", "text"].includes(String(block["type"]))) {
            return [];
        }
        const text = textValue(block["text"]);
        return text === null ? [] : [text];
    });
    return parts.length > 0 ? parts.join("\n\n") : null;
}

export function codebuddyMessage(
    entry: Record<string, unknown>,
): { readonly role: "user" | "assistant"; readonly text: string } | null {
    const role = entry["role"];
    if (entry["type"] !== "message" || (role !== "user" && role !== "assistant")) {
        return null;
    }
    const provider = entry["providerData"];
    if (role === "user" && record(provider) && provider["skipRun"] === true) {
        return null;
    }
    const text = codebuddyContentText(entry["content"]);
    return text === null ? null : { role, text };
}

export function decodeCodeBuddyTranscript(text: string, pageOffset: number): readonly TranscriptRow[] {
    const rows: TranscriptRow[] = [];
    for (const [index, line] of text.split("\n").entries()) {
        let entry: unknown;
        try {
            entry = JSON.parse(line);
        } catch {
            continue;
        }
        if (!record(entry)) {
            continue;
        }
        const id = [pageOffset, index].join(":");
        const callId = textValue(entry["callId"]);
        switch (entry["type"]) {
            case "message": {
                const message = codebuddyMessage(entry);
                if (message !== null) {
                    rows.push({ id, role: message.role, blocks: [{ kind: "text", text: message.text }] });
                }
                break;
            }
            case "function_call":
                rows.push({
                    id,
                    role: "assistant",
                    blocks: [
                        { kind: "tool", callId, name: textValue(entry["name"]) ?? "Tool", input: entry["arguments"] },
                    ],
                });
                break;
            case "function_call_result":
                rows.push({
                    id,
                    role: "system",
                    blocks: [
                        {
                            kind: "result",
                            callId,
                            failed: entry["status"] === "error" || entry["status"] === "failed",
                            text: textValue(entry["output"]) ?? JSON.stringify(entry["output"], null, 2) ?? "",
                        },
                    ],
                });
                break;
        }
    }
    return rows;
}
