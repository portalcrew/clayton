import type { DirectoryListing } from "@clayton/client";
import { ArrowUp, Clipboard, Download, File as FileIcon, Folder, RefreshCw, Upload, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { type ReactNode, useRef, useState } from "react";

export function FileExplorerPanel({
    children,
    onClose,
}: {
    readonly children: ReactNode;
    readonly onClose: () => void;
}) {
    const opener = useRef<HTMLElement | null>(null);
    return (
        <Dialog.Root
            open
            onOpenChange={(open) => {
                if (!open) {
                    onClose();
                }
            }}
        >
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
                <Dialog.Content
                    onOpenAutoFocus={() => {
                        if (opener.current === null && document.activeElement instanceof HTMLElement) {
                            opener.current = document.activeElement;
                        }
                    }}
                    onCloseAutoFocus={(event) => {
                        if (opener.current?.isConnected) {
                            event.preventDefault();
                            opener.current.focus();
                        }
                    }}
                    className="fixed inset-0 z-50 flex min-w-0 flex-col border-l border-white/10 bg-zinc-950 text-zinc-200 shadow-2xl sm:left-auto sm:w-[min(42rem,85vw)]"
                >
                    <header className="flex items-start gap-4 border-b border-white/10 p-4">
                        <div className="min-w-0 flex-1">
                            <Dialog.Title className="text-lg font-semibold">Files</Dialog.Title>
                            <Dialog.Description className="mt-1 text-sm text-zinc-400">
                                Files on this computer. Transfers are end-to-end encrypted. Up to 32 MiB per file.
                            </Dialog.Description>
                        </div>
                        <Dialog.Close
                            aria-label="Close files"
                            className="min-h-11 min-w-11 rounded-lg hover:bg-white/10"
                        >
                            <X className="mx-auto size-5" />
                        </Dialog.Close>
                    </header>
                    {children}
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}
export function FolderPath({
    path,
    disabled,
    onGo,
}: {
    readonly path: string;
    readonly disabled: boolean;
    readonly onGo: (path: string) => void;
}) {
    const [draft, setDraft] = useState(path);
    return (
        <form
            className="flex gap-2 border-b border-white/10 p-3"
            onSubmit={(event) => {
                event.preventDefault();
                onGo(draft);
            }}
        >
            <input
                aria-label="Folder path"
                maxLength={32768}
                value={draft}
                onChange={(event) => setDraft(event.currentTarget.value)}
                disabled={disabled}
                spellCheck={false}
                className="min-h-11 min-w-0 flex-1 rounded-lg border border-white/15 bg-zinc-900 px-3 font-mono text-sm"
            />
            <button
                disabled={disabled}
                type="submit"
                className="min-h-11 rounded-lg bg-emerald-400 px-4 text-sm font-medium text-zinc-950 disabled:opacity-50"
            >
                Go
            </button>
        </form>
    );
}
const action =
    "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-3 text-sm hover:bg-white/10 disabled:opacity-40";
function size(bytes: number) {
    return bytes < 1024
        ? `${bytes} B`
        : bytes < 1024 * 1024
          ? `${(bytes / 1024).toFixed(1)} KiB`
          : `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}
export function FolderContents({
    listing,
    revealedName,
    busy,
    onOpen,
    onRefresh,
    onUpload,
    onDownload,
    onCopy,
    onMore,
}: {
    readonly listing: DirectoryListing;
    readonly revealedName: string | null;
    readonly busy: boolean;
    readonly onOpen: (path: string) => void;
    readonly onRefresh: () => void;
    readonly onUpload: (files: readonly File[]) => void;
    readonly onDownload: (path: string, name: string) => void;
    readonly onCopy: (path: string) => void;
    readonly onMore: () => void;
}) {
    return (
        <>
            <nav
                aria-label="File actions"
                className="flex flex-wrap items-center gap-1 border-b border-white/10 px-2 py-1"
            >
                <button
                    type="button"
                    className={action}
                    disabled={busy || listing.parent === listing.path}
                    onClick={() => onOpen(listing.parent)}
                >
                    <ArrowUp className="size-4" />
                    Up
                </button>
                <button type="button" className={action} disabled={busy} onClick={onRefresh}>
                    <RefreshCw className="size-4" />
                    Refresh
                </button>
                <label
                    className={`${action} relative ml-auto cursor-pointer overflow-hidden bg-emerald-400/10 text-emerald-300 focus-within:ring-2 focus-within:ring-emerald-400`}
                >
                    <Upload className="size-4" />
                    Upload
                    <input
                        aria-label="Upload files"
                        type="file"
                        multiple
                        disabled={busy}
                        className="absolute inset-0 cursor-pointer opacity-0"
                        onChange={(event) => {
                            const files = Array.from(event.currentTarget.files ?? []);
                            event.currentTarget.value = "";
                            onUpload(files);
                        }}
                    />
                </label>
            </nav>
            <section className="min-h-0 flex-1 overflow-auto" aria-label="Folder contents">
                {listing.entries.length === 0 ? (
                    <p className="px-4 py-12 text-center text-sm text-zinc-500">
                        This folder is empty. Upload files to use them on this computer.
                    </p>
                ) : (
                    <ul className="divide-y divide-white/5">
                        {listing.entries.map((entry) => (
                            <li
                                key={entry.path}
                                aria-current={entry.name === revealedName ? "true" : undefined}
                                className="flex min-w-0 items-center gap-1 px-2 py-1 aria-[current=true]:bg-emerald-400/15"
                                ref={
                                    entry.name === revealedName
                                        ? (node) => node?.scrollIntoView?.({ block: "nearest" })
                                        : undefined
                                }
                            >
                                {entry.kind === "directory" ? (
                                    <Folder aria-hidden="true" className="mx-2 size-5 shrink-0 text-emerald-300" />
                                ) : (
                                    <FileIcon aria-hidden="true" className="mx-2 size-5 shrink-0 text-zinc-500" />
                                )}
                                <div className="min-w-0 flex-1">
                                    {entry.kind === "directory" ? (
                                        <button
                                            type="button"
                                            disabled={busy}
                                            aria-label={`Open ${entry.name}`}
                                            onClick={() => onOpen(entry.path)}
                                            className="min-h-11 w-full truncate text-left text-sm hover:text-emerald-300"
                                        >
                                            {entry.name}
                                        </button>
                                    ) : (
                                        <p className="truncate text-sm" title={entry.name}>
                                            {entry.name}
                                        </p>
                                    )}
                                    {entry.kind === "file" ? (
                                        <p className="text-xs text-zinc-500">{size(entry.size)}</p>
                                    ) : null}
                                </div>
                                <button
                                    type="button"
                                    className={action}
                                    disabled={busy}
                                    aria-label={`Copy path for ${entry.name}`}
                                    title="Copy full path"
                                    onClick={() => onCopy(entry.path)}
                                >
                                    <Clipboard className="size-4" />
                                </button>
                                {entry.kind === "file" ? (
                                    <button
                                        type="button"
                                        className={action}
                                        disabled={busy}
                                        aria-label={`Download ${entry.name}`}
                                        title="Download"
                                        onClick={() => onDownload(entry.path, entry.name)}
                                    >
                                        <Download className="size-4" />
                                    </button>
                                ) : null}
                            </li>
                        ))}
                    </ul>
                )}
                <div className="flex items-center justify-between gap-3 p-4 text-sm text-zinc-400">
                    <span>{listing.entries.length} items</span>
                    {listing.next !== null ? (
                        <button type="button" className={action} onClick={onMore} disabled={busy}>
                            Load more
                        </button>
                    ) : null}
                </div>
            </section>
        </>
    );
}
