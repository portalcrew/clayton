import type { ReactNode } from "react";
import { TranscriptMermaid } from "../transcript-mermaid.tsx";

export function MarkdownMermaid({
    content,
    className,
    renderEnabled,
    pendingContent,
}: {
    readonly content: string;
    readonly className?: string;
    readonly renderEnabled: boolean;
    readonly pendingContent?: ReactNode;
}) {
    return (
        <div className={className}>
            {pendingContent}
            {renderEnabled ? <TranscriptMermaid key={content} source={content} /> : null}
        </div>
    );
}
