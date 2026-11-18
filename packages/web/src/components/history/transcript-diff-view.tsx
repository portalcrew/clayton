import { NativeChatDiffView } from "./orca/NativeChatDiffView.tsx";
import type { NativeChatDiffLine } from "./orca/transcript-diff.ts";

export function TranscriptDiffView({
    lines,
    wrapped,
}: {
    readonly lines: readonly NativeChatDiffLine[];
    readonly wrapped: boolean;
}) {
    return (
        <section
            aria-label="Diff"
            className={
                wrapped
                    ? "max-h-80 overflow-auto"
                    : "max-h-80 overflow-auto [&_[data-native-chat-code-content]]:min-w-max [&_[data-native-chat-code-content]>div]:whitespace-pre"
            }
        >
            <NativeChatDiffView lines={lines} />
        </section>
    );
}
