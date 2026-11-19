import type { DirectoryListing } from "@clayton/client";
import { ArrowUp, Clipboard, Download, File as FileIcon, Folder, RefreshCw, Upload, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { type ReactNode, useRef, useState } from "react";
import { buttonClassName } from "../ui/button.tsx";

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
                <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 motion-safe:animate-fade-in" />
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
                    className="fixed inset-0 z-50 flex min-w-0 flex-col bg-background text-foreground shadow-floating motion-safe:animate-sheet-enter sm:inset-y-2 sm:right-2 sm:left-auto sm:w-[min(42rem,85vw)] sm:rounded-overlay sm:border-[1px] sm:border-white sm:motion-safe:animate-panel-enter"
                >
                    <header className="flex items-start gap-4 px-5 pt-4 pb-3">
                        <div className="min-w-0 flex-1">
                            <Dialog.Title className="pt-1.5 text-16 font-semibold">Files</Dialog.Title>
                            <Dialog.Description className="mt-1 text-13 text-text-3">
                                Files on this computer. Transfers are end-to-end encrypted. Up to 32 MiB per file.
                            </Dialog.Description>
                        </div>
                        <Dialog.Close
                            aria-label="Close files"
                            className="-mr-2 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-text-2 outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground active:bg-fill-4 pointer-coarse:size-11"
                        >
                            <X aria-hidden="true" className="size-4" />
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
            className="flex gap-2 px-4 pb-3"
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
                className="min-h-9 min-w-0 flex-1 rounded-full border border-border bg-white px-4 font-mono text-13 text-foreground outline-none transition-colors duration-150 hover:border-text-4 disabled:bg-surface-subtle disabled:text-text-3 pointer-coarse:min-h-11"
            />
            <button disabled={disabled} type="submit" className={buttonClassName("secondary")}>
                Go
            </button>
        </form>
    );
}
const action =
    "inline-flex min-h-9 min-w-9 items-center justify-center gap-1.5 rounded-full px-3 text-13 font-medium text-text-2 outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground active:bg-fill-4 disabled:pointer-events-none disabled:opacity-40 pointer-coarse:min-h-11 pointer-coarse:min-w-11 [&_svg]:size-4 [&_svg]:shrink-0";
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
                className="flex flex-wrap items-center gap-1 border-b border-black/[0.06] px-3 pb-2"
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
                    className={`${buttonClassName("primary")} relative ml-auto cursor-pointer overflow-hidden focus-within:shadow-[var(--focus-ring-shadow)]`}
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
                    <p className="px-4 py-12 text-center text-13 text-text-3">
                        This folder is empty. Upload files to use them on this computer.
                    </p>
                ) : (
                    <ul className="px-2 py-1">
                        {listing.entries.map((entry) => (
                            <li
                                key={entry.path}
                                aria-current={entry.name === revealedName ? "true" : undefined}
                                className="flex min-w-0 items-center gap-1 rounded-[16px] px-1 transition-colors duration-150 hover:bg-fill-2 aria-[current=true]:bg-primary-subtle"
                                ref={
                                    entry.name === revealedName
                                        ? (node) => node?.scrollIntoView?.({ block: "nearest" })
                                        : undefined
                                }
                            >
                                {entry.kind === "directory" ? (
                                    <Folder
                                        aria-hidden="true"
                                        className="mx-2 size-[18px] shrink-0 fill-primary/15 text-primary"
                                    />
                                ) : (
                                    <FileIcon aria-hidden="true" className="mx-2 size-[18px] shrink-0 text-text-3" />
                                )}
                                <div className="min-w-0 flex-1">
                                    {entry.kind === "directory" ? (
                                        <button
                                            type="button"
                                            disabled={busy}
                                            aria-label={`Open ${entry.name}`}
                                            onClick={() => onOpen(entry.path)}
                                            className="min-h-10 w-full truncate text-left text-14 text-foreground outline-none pointer-coarse:min-h-11"
                                        >
                                            {entry.name}
                                        </button>
                                    ) : (
                                        <p className="truncate pt-1.5 text-14 text-foreground" title={entry.name}>
                                            {entry.name}
                                        </p>
                                    )}
                                    {entry.kind === "file" ? (
                                        <p className="pb-1.5 text-12 text-text-3">{size(entry.size)}</p>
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
                <div className="flex items-center justify-between gap-3 px-5 py-4 text-12 text-text-3">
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
