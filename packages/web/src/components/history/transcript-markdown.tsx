import Markdown, { type Components, type Options } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly";
import remarkGfm from "remark-gfm";
import { remarkAutolinkLiteralProseBoundary } from "./orca/remark-autolink-literal-prose-boundary.ts";
import { TranscriptImage, TranscriptLink } from "./transcript-assets.tsx";
import { TranscriptCodeBlock } from "./transcript-code-block.tsx";

// Orca's native chat grammar, with single tildes kept as prose for numeric ranges.
const remarkPlugins: Options["remarkPlugins"] = [
    [remarkGfm, { singleTilde: false }],
    remarkCjkFriendly,
    remarkAutolinkLiteralProseBoundary,
    remarkBreaks,
];

const components: Components = {
    pre: ({ children }) => <TranscriptCodeBlock>{children}</TranscriptCodeBlock>,
    a: ({ href, children }) => <TranscriptLink href={href}>{children}</TranscriptLink>,
    img: ({ src, alt }) => <TranscriptImage src={src} alt={alt} />,
    table: ({ children }) => (
        <div className="overflow-x-auto">
            <table className="border-collapse [&_td]:border [&_td]:border-white/15 [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-white/15 [&_th]:bg-white/5 [&_th]:px-2 [&_th]:py-1">
                {children}
            </table>
        </div>
    ),
};

export function TranscriptMarkdown({ text }: { readonly text: string }) {
    return (
        <div className="space-y-2 text-sm leading-relaxed [overflow-wrap:anywhere] [&_blockquote]:border-l-2 [&_blockquote]:border-white/20 [&_blockquote]:pl-3 [&_code]:rounded [&_code]:bg-white/8 [&_code]:px-1 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_ul]:list-disc [&_ul]:pl-5">
            <Markdown components={components} remarkPlugins={remarkPlugins} skipHtml urlTransform={(value) => value}>
                {text}
            </Markdown>
        </div>
    );
}
