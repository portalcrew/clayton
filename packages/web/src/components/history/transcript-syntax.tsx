import { Fragment, type ReactNode, useEffect, useState } from "react";
import type { ThemedToken } from "shiki";
import type { HighlightLanguage } from "./orca/code-language.ts";

export function TranscriptSyntax({
    code,
    language,
    children,
}: {
    readonly code: string;
    readonly language: HighlightLanguage;
    readonly children: ReactNode;
}) {
    const [highlight, setHighlight] = useState<{
        readonly code: string;
        readonly language: HighlightLanguage;
        readonly lines: readonly (readonly ThemedToken[])[];
    } | null>(null);
    useEffect(() => {
        if (code.length > 16_000 || code.split("\n", 401).length > 400) {
            return;
        }
        const life = new AbortController();
        const { signal } = life;
        void import("./transcript-syntax-engine.ts")
            .then(({ highlightTranscript }) => highlightTranscript(code, language, signal))
            .then(
                (lines) => {
                    if (!signal.aborted) {
                        setHighlight({ code, language, lines });
                    }
                },
                () => undefined,
            );
        return () => life.abort();
    }, [code, language]);

    if (highlight === null || highlight.code !== code || highlight.language !== language) {
        return children;
    }
    return (
        <code>
            {highlight.lines.map((line, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: tokenized lines belong to one immutable code string.
                <Fragment key={index}>
                    {index > 0 ? "\n" : null}
                    {line.map(({ content, color, offset }) => (
                        <span key={offset} style={{ color }}>
                            {content}
                        </span>
                    ))}
                </Fragment>
            ))}
        </code>
    );
}
