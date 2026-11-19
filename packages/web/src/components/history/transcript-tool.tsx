import {
    formatToolInput,
    NativeChatToolLine,
    NativeChatToolRun,
    normalizeToolInput,
} from "virtual:clayton-orca-markdown";
import type { ComponentProps } from "react";
import type { NativeChatToolResultBlock } from "../../view-models/computer/orca/transcript-record.ts";
import { OrcaTooltips } from "./orca/history-renderer-runtime.tsx";
import { TranscriptDisclosure } from "./transcript-disclosure.tsx";

export function TranscriptTool({
    disclosureKey,
    name,
    input,
    result,
}: {
    readonly disclosureKey: string;
    readonly name: string;
    readonly input: unknown;
    readonly result: NativeChatToolResultBlock | undefined;
}) {
    const normalized = normalizeToolInput(input);
    const argumentsText = formatToolInput(normalized);
    const toolInput = name === "apply_patch" && typeof normalized === "string" ? { patch: normalized } : normalized;
    return (
        <div className="flex min-w-0 items-start gap-2">
            <div className="min-w-0 flex-1">
                <NativeChatToolLine
                    block={{ type: "tool-call", name, input: toolInput }}
                    result={result}
                    disclosureKey={disclosureKey}
                />
                {argumentsText !== "" && (
                    <TranscriptDisclosure disclosureKey={["raw", disclosureKey].join(":")} className="ml-6">
                        <summary className="cursor-pointer text-xs text-text-3">Raw input</summary>
                        <pre className="my-1 max-h-64 overflow-auto whitespace-pre-wrap font-mono text-xs">
                            {argumentsText}
                        </pre>
                    </TranscriptDisclosure>
                )}
            </div>
            {result?.isError === true ? <span className="text-xs text-destructive">Failed</span> : null}
            {result === undefined ? <span className="text-xs text-text-3">Result unavailable</span> : null}
        </div>
    );
}

export function TranscriptToolResult({
    result,
    disclosureKey,
}: {
    readonly result: NativeChatToolResultBlock;
    readonly disclosureKey: string;
}) {
    return <NativeChatToolLine block={result} disclosureKey={disclosureKey} />;
}

export function SavedToolRun(props: ComponentProps<typeof NativeChatToolRun>) {
    return (
        <section aria-label="Tool activity" className="rounded-md border border-black/[0.06] bg-fill-2 px-2.5 py-1.5">
            <OrcaTooltips>
                <NativeChatToolRun {...props} />
            </OrcaTooltips>
        </section>
    );
}
