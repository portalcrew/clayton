import { CommentMarkdown, remarkNativeChatFileDestinations } from "virtual:clayton-orca-markdown";
import type { ComponentProps } from "react";
import { TranscriptImage, TranscriptLink } from "./transcript-assets.tsx";
import { TranscriptCodeBlock } from "./transcript-code-block.tsx";

const extension: NonNullable<ComponentProps<typeof CommentMarkdown>["extension"]> = {
    remarkPlugins: [remarkNativeChatFileDestinations],
    sanitizeAttributes: {},
    components: {
        a: ({ href, children }) => <TranscriptLink href={href}>{children}</TranscriptLink>,
        img: ({ src, alt }) => <TranscriptImage src={src} alt={alt} />,
        // A picture source can override the encrypted blob URL on its child image.
        source: () => null,
    },
};

export function TranscriptMarkdown({ text }: { readonly text: string }) {
    return (
        <CommentMarkdown
            content={text}
            className="space-y-2 text-sm leading-relaxed [&_blockquote]:border-l-2 [&_blockquote]:border-white/20 [&_blockquote]:pl-3 [&_code]:rounded [&_code]:bg-white/8 [&_code]:px-1 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_td]:border [&_td]:border-white/15 [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-white/15 [&_th]:bg-white/5 [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc [&_ul]:pl-5"
            variant="document"
            math
            unknownHtmlAsText
            keepMermaidSourceWhilePending
            renderCodeBlock={TranscriptCodeBlock}
            singleTildeStrikethrough={false}
            extension={extension}
        />
    );
}
