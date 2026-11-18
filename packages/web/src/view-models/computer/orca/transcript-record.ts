// From stablyai/orca at 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
// Types and constants from native-chat-types.ts; helpers from trimmed-string.ts and session-record-time.ts.
export const CODEX_EVENT_TURN_ABORTED = "turn_aborted";
export const NATIVE_CHAT_INTERRUPTED_STATUS_TEXT = "Conversation interrupted";

// The subset of Orca's native chat contract that the read-only rollout decoder emits.
export type NativeChatBlock =
    | { readonly type: "text"; readonly text: string; readonly presentation?: string }
    | { readonly type: "tool-call"; readonly name: string; readonly input: unknown; readonly callId?: string }
    | NativeChatToolResultBlock
    | NativeChatImageRefBlock
    | { readonly type: "document-ref" };

export type NativeChatToolResultBlock = {
    readonly type: "tool-result";
    readonly output: string;
    readonly isError?: boolean;
    readonly callId?: string;
};
export type NativeChatImageRefBlock = {
    readonly type: "image-ref";
    readonly path?: string;
    readonly url?: string;
    readonly alt?: string;
};

export interface NativeChatMessage {
    readonly id: string;
    readonly role: "user" | "assistant" | "tool" | "reasoning" | "system";
    readonly blocks: readonly NativeChatBlock[];
    readonly timestamp: number | null;
    readonly source: "transcript";
}

export function record(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asRecord(value: unknown): Record<string, unknown> | null {
    return record(value) ? value : null;
}

export function extractString(value: unknown): string | null {
    if (typeof value !== "string") {
        return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

export function timestampMs(value: unknown): number {
    if (typeof value === "string") {
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) ? parsed : Number.NaN;
    }
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
        return Number.NaN;
    }
    return value > 1_000_000_000_000 ? value : value * 1000;
}
