// Part projection from stablyai/orca at 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
// src/main/native-chat/transcript-history/opencode/transcript-opencode-part-blocks.ts
import { asRecord, extractString, type NativeChatBlock } from "./transcript-record.ts";

export function openCodePart(part: Record<string, unknown>): readonly NativeChatBlock[] {
    switch (part["type"]) {
        case "text": {
            const text = extractString(part["text"]);
            return !text || part["synthetic"] === true ? [] : [{ type: "text", text }];
        }
        case "reasoning": {
            const text = extractString(part["text"]);
            return text ? [{ type: "text", text, presentation: "reasoning" }] : [];
        }
        case "tool": {
            const state = asRecord(part["state"]);
            const name = extractString(part["tool"]) ?? "tool";
            const callId = extractString(part["callID"]) ?? extractString(part["id"]);
            const output = state?.["output"];
            const error = state?.["error"];
            const blocks: NativeChatBlock[] = [
                { type: "tool-call", name, input: state?.["input"], ...(callId ? { callId } : {}) },
            ];
            if (typeof output === "string" || error != null) {
                blocks.push({
                    type: "tool-result",
                    ...(callId ? { callId } : {}),
                    output:
                        typeof output === "string" ? output : typeof error === "string" ? error : JSON.stringify(error),
                    ...(error != null ? { isError: true } : {}),
                });
            }
            return blocks;
        }
        case "patch":
            return [
                {
                    type: "tool-call",
                    name: "patch",
                    input: {
                        hash: extractString(part["hash"]),
                        files: Array.isArray(part["files"])
                            ? part["files"].filter((file) => typeof file === "string")
                            : [],
                    },
                },
            ];
        case "file":
            return extractString(part["mime"])?.startsWith("image/") && extractString(part["url"])
                ? [{ type: "image-ref" }]
                : [];
        default:
            return [];
    }
}
