import { useId } from "react";
import { useBlobPreview } from "./use-blob-preview.ts";

// Orca handles Mermaid at the fence level, outside the code block's preformatted subtree.
export function isMermaidFence(className: string | undefined): boolean {
    return /\blanguage-mermaid\b/u.test(className ?? "");
}

export function TranscriptMermaid({ source }: { readonly source: string }) {
    const { preview: diagram, open } = useBlobPreview();
    const id = `history-diagram-${useId().replace(/[^A-Za-z0-9_-]/gu, "")}`;
    const render = (signal: AbortSignal) =>
        import("./transcript-mermaid-engine.ts").then(({ renderTranscriptDiagram }) =>
            renderTranscriptDiagram(source, id, signal),
        );

    if (diagram.kind === "ready") {
        return (
            <figure className="overflow-auto border-t border-white/10 p-2">
                <img src={diagram.url} alt="Mermaid diagram" className="mx-auto max-h-96 max-w-full object-contain" />
            </figure>
        );
    }
    return (
        <div className="border-t border-white/10 p-2">
            {diagram.kind === "idle" ? (
                <button
                    type="button"
                    className="rounded-md border border-white/15 px-2.5 py-1.5 text-xs hover:bg-white/10"
                    onClick={() => open(render)}
                >
                    Preview diagram
                </button>
            ) : (
                <p role="status" className="text-xs text-zinc-400">
                    {diagram.kind === "loading"
                        ? "Rendering diagram..."
                        : "Diagram preview unavailable. The source is shown above."}
                </p>
            )}
        </div>
    );
}
