import { diffFromText } from "virtual:clayton-orca-markdown";
import { Check, Copy, WrapText } from "lucide-react";
import { createContext, isValidElement, type ReactNode, useContext, useState } from "react";
import { codeLanguage } from "./orca/code-language.ts";
import { TranscriptDiffView } from "./transcript-diff-view.tsx";
import { TranscriptSyntax } from "./transcript-syntax.tsx";

export const TranscriptClipboard = createContext<((text: string) => Promise<void>) | null>(null);

// Code extraction adapted from stablyai/orca's NativeChatCodeBlock at 2f5abbcc3cce3f84348e419aafa3cbad032d7953 (MIT).
function extractCodeText(node: ReactNode): string {
    if (typeof node === "string" || typeof node === "number") {
        return String(node);
    }
    if (Array.isArray(node)) {
        return node.map(extractCodeText).join("");
    }
    if (isValidElement<{ readonly children?: ReactNode }>(node)) {
        return extractCodeText(node.props.children);
    }
    return "";
}

const action =
    "grid min-h-8 min-w-8 place-items-center rounded text-text-3 outline-none hover:bg-fill-2 hover:text-foreground aria-pressed:bg-fill-3 aria-pressed:text-foreground";

export function TranscriptCodeBlock({
    children,
    language,
}: {
    readonly children?: ReactNode;
    readonly language?: string;
}) {
    const clipboard = useContext(TranscriptClipboard);
    const [wrapped, setWrapped] = useState(false);
    const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
    const code = extractCodeText(children);
    const spec = codeLanguage(language);
    const label = spec?.label ?? language;
    const diff = spec?.id === "diff" ? diffFromText(code) : null;
    const wrapLabel = wrapped ? "Disable line wrap" : "Wrap lines";
    const copyLabel = copy === "copied" ? "Code copied" : "Copy code";
    return (
        <fieldset
            aria-label={label === undefined ? "Code block" : `${label} code`}
            className="min-w-0 max-w-full overflow-hidden rounded-lg border border-black/[0.06] bg-surface-subtle"
        >
            <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] px-2.5 py-1">
                <span className="min-w-0 truncate text-xs text-text-3">{label ?? "Code"}</span>
                <div className="flex shrink-0 items-center gap-1">
                    <button
                        type="button"
                        className={action}
                        aria-pressed={wrapped}
                        aria-label={wrapLabel}
                        title={wrapLabel}
                        onClick={() => setWrapped(!wrapped)}
                    >
                        <WrapText aria-hidden="true" className="size-4" />
                    </button>
                    <button
                        type="button"
                        className={action}
                        aria-label={copyLabel}
                        title={copyLabel}
                        disabled={clipboard === null}
                        onClick={() => {
                            void clipboard?.(code).then(
                                () => setCopy("copied"),
                                () => setCopy("failed"),
                            );
                        }}
                    >
                        {copy === "copied" ? (
                            <Check aria-hidden="true" className="size-4" />
                        ) : (
                            <Copy aria-hidden="true" className="size-4" />
                        )}
                    </button>
                </div>
            </div>
            {diff !== null ? (
                <TranscriptDiffView lines={diff} wrapped={wrapped} />
            ) : (
                <pre
                    className={
                        wrapped
                            ? "whitespace-pre-wrap px-3 py-2 text-xs [overflow-wrap:anywhere]"
                            : "overflow-x-auto whitespace-pre px-3 py-2 text-xs"
                    }
                >
                    {spec !== undefined && spec.id !== "diff" ? (
                        <TranscriptSyntax code={code} language={spec.id}>
                            {children}
                        </TranscriptSyntax>
                    ) : (
                        children
                    )}
                </pre>
            )}
            <span role="status" className={copy === "failed" ? "block px-3 pb-2 text-xs text-warning-ink" : "sr-only"}>
                {copy === "failed" ? "Could not copy code." : copy === "copied" ? "Code copied." : ""}
            </span>
        </fieldset>
    );
}
