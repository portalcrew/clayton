import type { NativeChatDiffLine, NativeChatEditFile } from "virtual:clayton-orca-markdown";
import { Bot } from "lucide-react";
import { Collapsible, Tooltip } from "radix-ui";
import { type ComponentProps, type ComponentType, createContext, type ReactNode, useContext } from "react";
import type { NativeChatBlock } from "../../../view-models/computer/orca/transcript-record.ts";
import { cn } from "../../utils/class-names.ts";
import { TranscriptImage } from "../transcript-assets.tsx";
import { TranscriptDisclosure } from "../transcript-disclosure.tsx";
import { TranscriptSyntax } from "../transcript-syntax.tsx";
import { codeLanguage } from "./code-language.ts";

export const OrcaReasoningMarkdownContext = createContext<ComponentType<{ readonly text: string }> | null>(null);

export const OrcaCollapsible = Collapsible.Root;
export const OrcaCollapsibleTrigger = Collapsible.Trigger;

export const OrcaTooltips = Tooltip.Provider;
export const OrcaTooltip = Tooltip.Root;
export const OrcaTooltipTrigger = Tooltip.Trigger;

export function OrcaTooltipContent({ className, ...props }: ComponentProps<typeof Tooltip.Content>) {
    return (
        <Tooltip.Portal>
            <Tooltip.Content
                {...props}
                className={cn("z-50 rounded-md bg-popover px-2 py-1 text-xs text-popover-foreground", className)}
            />
        </Tooltip.Portal>
    );
}

export function OrcaSavedNotice({
    block,
    messageId,
}: {
    readonly block: Extract<NativeChatBlock, { readonly type: "text" }>;
    readonly messageId: string;
}) {
    if (block.presentation === "compaction") {
        return (
            <TranscriptDisclosure
                disclosureKey={["summary", messageId].join(":")}
                className="my-1 min-w-0 rounded-md bg-white/4 px-2.5 py-1.5"
            >
                <summary className="cursor-pointer break-words text-xs text-zinc-400 focus-visible:outline-emerald-400">
                    Context summary
                </summary>
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-xs text-zinc-300 [overflow-wrap:anywhere]">
                    {block.text}
                </pre>
            </TranscriptDisclosure>
        );
    }
    return <OrcaReasoningMarkdown content={block.text} />;
}

export function OrcaSavedAgentIcon({ size }: { readonly size: number }) {
    return <Bot aria-hidden size={size} />;
}

export function OrcaSavedTextAttachments({
    content,
    renderText,
}: {
    readonly content: string;
    readonly renderText: (text: string) => ReactNode;
}) {
    return <>{renderText(content)}</>;
}

export function OrcaReadImages({
    blocks,
    className,
}: {
    readonly blocks: readonly NativeChatBlock[];
    readonly className?: string;
}) {
    const images = blocks.flatMap((block, index) => {
        if (block.type !== "image-ref") {
            return [];
        }
        const src = block.path ?? block.url;
        // biome-ignore lint/suspicious/noArrayIndexKey: attachment positions follow the saved block order.
        return [<TranscriptImage key={index} src={src} alt={block.alt} />];
    });
    return images.length > 0 ? <div className={className}>{images}</div> : null;
}

export function OrcaReasoningMarkdown({ content }: { readonly content: string }) {
    const Markdown = useContext(OrcaReasoningMarkdownContext);
    return Markdown === null ? <p>{content}</p> : <Markdown text={content} />;
}

export function OrcaCollapsibleContent({
    children,
    animation: _animation,
    ...props
}: ComponentProps<typeof Collapsible.Content> & { readonly animation?: "height" }) {
    return <Collapsible.Content {...props}>{children}</Collapsible.Content>;
}

export function OrcaButton({
    variant: _variant,
    size: _size,
    className,
    ...props
}: ComponentProps<"button"> & { readonly variant?: "ghost"; readonly size?: "xs" }) {
    return (
        <button
            {...props}
            className={cn(
                "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-300 hover:bg-white/10 focus-visible:outline-emerald-400",
                className,
            )}
        />
    );
}

export function OrcaHighlightedCode({ code, language }: { readonly code: string; readonly language: string }) {
    const spec = codeLanguage(language);
    return spec === undefined || spec.id === "diff" ? (
        code
    ) : (
        <TranscriptSyntax code={code} language={spec.id}>
            {code}
        </TranscriptSyntax>
    );
}

export function displayPatchFiles(files: readonly NativeChatEditFile[]): readonly NativeChatDiffLine[] | null {
    return files.length === 0
        ? null
        : files.flatMap<NativeChatDiffLine>(({ path, lines }) => [
              { kind: "meta", text: path },
              ...displayEditLines(lines),
          ]);
}

function displayEditLines(lines: NativeChatEditFile["lines"]): readonly NativeChatDiffLine[] {
    return lines.map(({ kind, text }) => (kind === "gap" ? { kind: "meta", text: "..." } : { kind, text }));
}
