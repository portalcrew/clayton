// Orca src/renderer/src/components/native-chat/tools/diffs/NativeChatDiffView.tsx
// 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT). Imports and readonly props adapted for Clayton.
import { cn } from "../../utils/class-names.ts";
import type { NativeChatDiffLine as DiffLine } from "./transcript-diff.ts";

export function NativeChatDiffView({ lines }: { readonly lines: readonly DiffLine[] }): React.JSX.Element {
    return (
        <div
            data-native-chat-code-content
            className="overflow-hidden rounded-lg border border-chat-code-border bg-chat-code-surface py-1 font-mono text-chat-code leading-relaxed text-chat-foreground"
        >
            {lines.map((line, i) => (
                <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: saved patch lines retain their order.
                    key={i}
                    className={cn(
                        "whitespace-pre-wrap break-words px-2",
                        line.kind === "add" && "bg-[var(--diff-added-background)] text-chat-diff-added",
                        line.kind === "del" && "bg-[var(--diff-removed-background)] text-chat-diff-removed",
                        line.kind === "meta" && "text-chat-foreground-faint",
                        line.kind === "context" && "text-chat-foreground",
                    )}
                >
                    {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                    {line.text}
                </div>
            ))}
        </div>
    );
}
