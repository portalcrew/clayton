import { normalizeToolInput, toolInputDisplay } from "./orca/tool-input.ts";

import { diffFromToolCall } from "./orca/transcript-diff.ts";
import { TranscriptDiffView } from "./transcript-diff-view.tsx";

export interface SavedToolResult {
    readonly text: string;
    readonly failed: boolean;
}

const detail =
    "max-h-64 overflow-auto whitespace-pre-wrap rounded border border-white/8 bg-black/20 px-2 py-1.5 font-mono text-xs [overflow-wrap:anywhere]";

export function TranscriptTool({
    name,
    input,
    results,
}: {
    readonly name: string;
    readonly input: unknown;
    readonly results: readonly SavedToolResult[];
}) {
    const { preview, detail: argumentsText } = toolInputDisplay(input);
    const diff = diffFromToolCall(name, normalizeToolInput(input));
    const failed = results.some((result) => result.failed);
    const status = failed ? "Failed" : results.length > 0 ? "Completed" : "Result unavailable";
    return (
        <details className="my-1 min-w-0 rounded-md bg-white/4 px-2.5 py-1.5">
            <summary className="cursor-pointer break-words text-xs leading-5 text-zinc-300 focus-visible:outline-emerald-400">
                <span className="inline-flex max-w-[calc(100%-1rem)] items-baseline gap-2 align-middle">
                    <span className="shrink-0 font-medium">{name.replaceAll("_", " ")}</span>
                    {preview !== "" && (
                        <span title={preview} className="min-w-0 truncate font-mono text-zinc-400">
                            {preview}
                        </span>
                    )}
                    <span className={failed ? "shrink-0 text-rose-300" : "shrink-0 text-zinc-400"}>{status}</span>
                </span>
            </summary>
            <div className="mt-2 space-y-2">
                {diff !== null && <TranscriptDiffView lines={diff} wrapped />}
                {argumentsText !== "" && diff === null && (
                    <div>
                        <p className="mb-1 text-xs text-zinc-400">Input</p>
                        <pre className={detail}>{argumentsText}</pre>
                    </div>
                )}
                {argumentsText !== "" && diff !== null && (
                    <details>
                        <summary className="cursor-pointer text-xs text-zinc-400">Raw input</summary>
                        <pre className={detail}>{argumentsText}</pre>
                    </details>
                )}
                {results.map(({ text, failed: error }, index) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: results are appended in transcript order.
                    <div key={index}>
                        <p className={error ? "mb-1 text-xs text-rose-300" : "mb-1 text-xs text-zinc-400"}>
                            {error ? "Error output" : "Output"}
                        </p>
                        <pre className={detail}>{text || "No output saved."}</pre>
                    </div>
                ))}
            </div>
        </details>
    );
}
