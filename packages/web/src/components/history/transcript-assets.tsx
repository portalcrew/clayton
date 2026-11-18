import { FileImage, FolderOpen } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import { transcriptHref } from "./orca/transcript-href.ts";
import { useBlobPreview } from "./use-blob-preview.ts";

export const TranscriptAssets = createContext<{
    readonly project: string | null;
    readonly reveal: (path: string) => void;
    readonly readImage: (path: string, signal: AbortSignal) => Promise<Blob>;
} | null>(null);

export function TranscriptLink({
    href,
    children,
}: {
    readonly href: string | undefined;
    readonly children: ReactNode;
}) {
    const assets = useContext(TranscriptAssets);
    const route = transcriptHref(href, assets?.project ?? null);
    const className = "inline text-emerald-200 underline underline-offset-2";
    if (route.kind === "web") {
        return (
            <a href={route.url} target="_blank" rel="noopener noreferrer" className={className}>
                {children}
            </a>
        );
    }
    if (route.kind === "file" && assets !== null) {
        return (
            <button
                type="button"
                title="Reveal in Files"
                className={className}
                onClick={() => assets.reveal(route.path)}
            >
                <FolderOpen aria-hidden="true" className="mr-1 inline size-3.5" />
                {children}
            </button>
        );
    }
    return <span>{children}</span>;
}

// Like Orca's deferred attachment cards, load an image only when the reader opens its preview.
function LocalImage({
    title,
    path,
    read,
}: {
    readonly title: string;
    readonly path: string;
    readonly read: (path: string, signal: AbortSignal) => Promise<Blob>;
}) {
    const { preview, open } = useBlobPreview();
    if (preview.kind === "ready") {
        return <img alt={title} src={preview.url} className="my-2 max-h-96 max-w-full rounded-md object-contain" />;
    }
    return (
        <span className="my-2 inline-block">
            <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-md border border-white/15 px-2.5 py-1.5 text-sm hover:bg-white/8 disabled:opacity-60"
                disabled={preview.kind !== "idle"}
                onClick={() => open((signal) => read(path, signal))}
            >
                <FileImage aria-hidden="true" className="size-4" />
                {`Preview ${title}`}
            </button>
            {preview.kind === "loading" && (
                <span role="status" className="ml-2 text-xs text-zinc-400">
                    Loading image...
                </span>
            )}
            {preview.kind === "failed" && (
                <span role="status" className="ml-2 text-xs text-zinc-400">
                    Image preview unavailable.
                </span>
            )}
        </span>
    );
}

export function TranscriptImage({ src, alt }: { readonly src: string | undefined; readonly alt: string | undefined }) {
    const assets = useContext(TranscriptAssets);
    const route = transcriptHref(src, assets?.project ?? null);
    const title = alt || (route.kind === "file" ? route.path.split("/").at(-1) : null) || "Image attachment";
    return route.kind === "file" && assets !== null && /\.(?:png|jpe?g|gif|webp)$/iu.test(route.path) ? (
        <LocalImage key={route.path} path={route.path} title={title} read={assets.readImage} />
    ) : (
        <span className="text-zinc-400">{title}</span>
    );
}
