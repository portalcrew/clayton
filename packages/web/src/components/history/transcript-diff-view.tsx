import type { NativeChatDiffLine } from "./orca/transcript-diff.ts";

// Line layout adapted from Orca's NativeChatDiffView. Marks remain visible without color.
export function TranscriptDiffView({
    lines,
    wrapped,
}: {
    readonly lines: readonly NativeChatDiffLine[];
    readonly wrapped: boolean;
}) {
    const lineClass = wrapped ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "whitespace-pre";
    return (
        <section
            aria-label="Diff"
            className="max-h-80 overflow-auto bg-black/20 py-1 font-mono text-xs leading-relaxed"
        >
            {lines.map(({ kind, text }, index) => {
                const value = kind === "add" ? "+".concat(text) : kind === "del" ? "-".concat(text) : text || " ";
                return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed-order lines in a static saved patch.
                    <div className={wrapped ? lineClass : `${lineClass} min-w-max`} key={index}>
                        {kind === "add" ? (
                            <ins className="block bg-emerald-400/10 px-3 text-emerald-200 no-underline">{value}</ins>
                        ) : kind === "del" ? (
                            <del className="block bg-rose-400/10 px-3 text-rose-200 no-underline">{value}</del>
                        ) : (
                            <span className={kind === "meta" ? "block px-3 text-zinc-400" : "block px-3 text-zinc-300"}>
                                {value}
                            </span>
                        )}
                    </div>
                );
            })}
        </section>
    );
}
