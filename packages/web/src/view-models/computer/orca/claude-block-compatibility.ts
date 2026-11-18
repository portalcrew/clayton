import { type NativeChatBlock, record } from "./transcript-record.ts";

interface ClaudeBlockDecoder {
    readonly decode: (content: unknown) => readonly NativeChatBlock[];
    readonly resultText: (content: unknown) => string;
    readonly resultFailed: (part: Record<string, unknown>) => boolean;
}

export function savedClaudeBlocks(
    { decode, resultText, resultFailed }: ClaudeBlockDecoder,
    content: unknown,
): readonly NativeChatBlock[] {
    if (!Array.isArray(content)) {
        return decode(content);
    }
    return content.flatMap((part: unknown): readonly NativeChatBlock[] => {
        const blocks = decode([part]);
        if (!record(part)) {
            return blocks;
        }
        switch (part["type"]) {
            case "thinking":
                return blocks.map((block) => (block.type === "text" ? { ...block, presentation: "reasoning" } : block));
            case "image":
                return blocks.length === 0 ? [{ type: "image-ref" }] : blocks;
            case "tool_result":
                return blocks.map((block) =>
                    block.type === "tool-result"
                        ? {
                              ...block,
                              output: resultText(part["content"]),
                              isError: resultFailed(part),
                          }
                        : block,
                );
            case "document":
                return [{ type: "document-ref" }];
            default:
                return blocks;
        }
    });
}
