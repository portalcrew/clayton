import { useStore } from "zustand";
import { FileExplorerPanel, FolderContents, FolderPath } from "../../components/files/file-browser.tsx";
import type { FileExplorerStore } from "../../view-models/terminal/file-explorer-store.ts";

export function FileExplorer({ store, onClose }: { readonly store: FileExplorerStore; readonly onClose?: () => void }) {
    const state = useStore(store);
    const busy = state.operation.kind === "running" || state.folder.kind === "more";
    const content = (
        <>
            <FolderPath
                key={state.path}
                path={state.path}
                disabled={busy || state.folder.kind === "unsupported"}
                onGo={state.navigate}
            />
            {state.folder.kind === "ready" || state.folder.kind === "more" ? (
                <FolderContents
                    listing={state.folder.listing}
                    revealedName={state.revealedName}
                    busy={busy}
                    onOpen={state.navigate}
                    onRefresh={state.refresh}
                    onUpload={state.upload}
                    onDownload={state.download}
                    onCopy={state.copyPath}
                    onMore={state.loadMore}
                />
            ) : state.folder.kind === "unsupported" ? (
                <div className="space-y-3 p-5 text-13 text-text-3">
                    <p>This computer's Clayton CLI does not support the file explorer yet.</p>
                    <p>
                        Ask the computer's owner to update it with <code>npx @portalcrew/clayton@latest restart</code>.
                        Restarting ends the current terminal.
                    </p>
                </div>
            ) : state.folder.kind === "loading" ? (
                <p role="status" className="p-5 text-13 text-text-3 motion-safe:animate-delayed-reveal">
                    Loading folder…
                </p>
            ) : (
                <p role="alert" className="p-5 text-13 text-destructive">
                    {state.folder.message}
                </p>
            )}
            <footer
                className={
                    // The idle hint is the first row a phone can spare; transfers, failures and notices still show.
                    state.operation.kind === "idle" && !state.operation.notice
                        ? "border-t border-black/[0.06] px-5 py-3 text-13 max-sm:hidden"
                        : "border-t border-black/[0.06] px-5 py-3 text-13"
                }
            >
                {state.operation.kind === "running" ? (
                    <div className="space-y-2">
                        <div className="flex items-center gap-3">
                            <span className="min-w-0 flex-1 truncate">{state.operation.name}</span>
                            <button
                                type="button"
                                className="min-h-9 rounded-full px-3 font-medium text-text-2 transition-colors duration-150 hover:bg-accent hover:text-foreground pointer-coarse:min-h-11"
                                onClick={state.cancel}
                            >
                                Cancel transfer
                            </button>
                        </div>
                        <progress
                            aria-label="File transfer progress"
                            value={state.operation.done}
                            max={Math.max(1, state.operation.total)}
                            className="h-1 w-full overflow-hidden rounded-full accent-foreground [&::-webkit-progress-bar]:bg-fill-3 [&::-webkit-progress-value]:bg-foreground [&::-moz-progress-bar]:bg-foreground"
                        />
                    </div>
                ) : state.operation.kind === "failed" ? (
                    <p role="alert" className="break-words text-destructive">
                        {state.operation.message}
                    </p>
                ) : (
                    <p role="status" className="text-text-3">
                        {state.operation.notice || "Upload to this folder, then reference the file path in your CLI."}
                    </p>
                )}
            </footer>
        </>
    );
    return onClose === undefined ? (
        <section aria-label="Files" className="flex h-full min-h-0 flex-col overflow-auto bg-background pt-3">
            {content}
        </section>
    ) : (
        <FileExplorerPanel onClose={onClose}>{content}</FileExplorerPanel>
    );
}
