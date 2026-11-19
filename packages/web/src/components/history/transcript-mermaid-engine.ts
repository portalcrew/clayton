import mermaid from "mermaid";

mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    maxTextSize: 10_000,
    maxEdges: 120,
    theme: "neutral",
    htmlLabels: false,
});

export async function renderTranscriptDiagram(source: string, id: string, signal: AbortSignal): Promise<Blob> {
    // Saved conversation text cannot override the renderer's configuration.
    if (source.length > 10_000 || source.trimStart().startsWith("---") || source.includes("%%{")) {
        throw new Error("Unsupported diagram configuration");
    }
    signal.throwIfAborted();
    const { svg } = await mermaid.render(id, source);
    signal.throwIfAborted();
    // Embedding as an image keeps SVG markup and link callbacks out of the page DOM.
    return new Blob([svg], { type: "image/svg+xml" });
}
