// From stablyai/orca at 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
// Types from native-chat-types.ts and helpers from trimmed-string.ts.
// The subset of Orca's native chat contract that the read-only rollout decoder emits.
export type NativeChatBlock =
    | { readonly type: "text"; readonly text: string; readonly presentation?: string | undefined }
    | NativeChatToolCallBlock
    | NativeChatToolResultBlock
    | NativeChatImageRefBlock
    | { readonly type: "document-ref" };

export type NativeChatToolCallBlock = {
    readonly type: "tool-call";
    readonly name: string;
    readonly input: unknown;
    readonly callId?: string | undefined;
};

export type NativeChatToolResultBlock = {
    readonly type: "tool-result";
    readonly output: string;
    readonly isError?: boolean | undefined;
    readonly callId?: string | undefined;
};
type NativeChatImageRefBlock = {
    readonly type: "image-ref";
    readonly path?: string | undefined;
    readonly url?: string | undefined;
    readonly alt?: string | undefined;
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
