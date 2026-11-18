import {
    formatToolInput,
    NativeChatToolLine,
    NativeChatToolRun,
    normalizeToolInput,
} from "virtual:clayton-orca-markdown";
import type { ComponentProps } from "react";
import type { NativeChatBlock, NativeChatToolResultBlock } from "../../view-models/computer/orca/transcript-record.ts";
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
                        <summary className="cursor-pointer text-xs text-zinc-400">Raw input</summary>
                        <pre className="my-1 max-h-64 overflow-auto whitespace-pre-wrap font-mono text-xs">
                            {argumentsText}
                        </pre>
                    </TranscriptDisclosure>
                )}
            </div>
            {result?.isError === true ? <span className="text-xs text-rose-300">Failed</span> : null}
            {result === undefined ? <span className="text-xs text-zinc-400">Result unavailable</span> : null}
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

type SavedToolRunProps = Omit<ComponentProps<typeof NativeChatToolRun>, "asides" | "disclosureId"> & {
    readonly asides?: ComponentProps<typeof NativeChatToolRun>["asides"] | undefined;
    readonly disclosureId: string;
};

export function SavedToolRun({ asides, ...props }: SavedToolRunProps) {
    const rawData = (
        <TranscriptDisclosure
            key="raw-tool-data"
            disclosureKey={["raw-activity", props.disclosureId].join(":")}
            className="ml-6 py-1 text-xs text-zinc-400"
            expandedContent={<RawToolData blocks={props.blocks} />}
        >
            <summary className="cursor-pointer">Raw tool data</summary>
        </TranscriptDisclosure>
    );
    return (
        <section aria-label="Tool activity" className="rounded-md border border-white/8 bg-white/3 px-2.5 py-1.5">
            <OrcaTooltips>
                <NativeChatToolRun
                    {...props}
                    asides={{ before: asides?.before ?? new Map(), after: [...(asides?.after ?? []), rawData] }}
                />
            </OrcaTooltips>
        </section>
    );
}

function RawToolData({ blocks }: { readonly blocks: readonly NativeChatBlock[] }) {
    return (
        <ol className="space-y-2 py-1">
            {blocks.map((block, index) => {
                const raw = rawToolData(block);
                return raw === null ? null : (
                    // biome-ignore lint/suspicious/noArrayIndexKey: block positions follow the saved order.
                    <li key={index}>
                        <p>{raw.label}</p>
                        <pre className="max-h-64 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
                            {raw.text}
                        </pre>
                    </li>
                );
            })}
        </ol>
    );
}

function rawToolData(block: NativeChatBlock): { readonly label: string; readonly text: string } | null {
    switch (block.type) {
        case "tool-call":
            return { label: block.name, text: formatToolInput(block.input) };
        case "tool-result":
            return { label: block.isError === true ? "Failed result" : "Result", text: block.output };
        default:
            return null;
    }
}
