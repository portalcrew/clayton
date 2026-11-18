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
                <div className="space-y-3 p-4 text-sm text-zinc-400">
                    <p>This computer's Clayton CLI does not support the file explorer yet.</p>
                    <p>
                        Ask the computer's owner to update it with <code>npx @portalcrew/clayton@latest restart</code>.
                        Restarting ends the current terminal.
                    </p>
                </div>
            ) : state.folder.kind === "loading" ? (
                <p role="status" className="p-4 text-sm text-zinc-400">
                    Loading folder…
                </p>
            ) : (
                <p role="alert" className="p-4 text-sm text-red-300">
                    {state.folder.message}
                </p>
            )}
            <footer className="border-t border-white/10 p-3 text-sm">
                {state.operation.kind === "running" ? (
                    <div className="space-y-2">
                        <div className="flex items-center gap-3">
                            <span className="min-w-0 flex-1 truncate">{state.operation.name}</span>
                            <button type="button" className="min-h-11 px-3 text-emerald-300" onClick={state.cancel}>
                                Cancel transfer
                            </button>
                        </div>
                        <progress
                            aria-label="File transfer progress"
                            value={state.operation.done}
                            max={Math.max(1, state.operation.total)}
                            className="h-1.5 w-full accent-emerald-400"
                        />
                    </div>
                ) : state.operation.kind === "failed" ? (
                    <p role="alert" className="break-words text-red-300">
                        {state.operation.message}
                    </p>
                ) : (
                    <p role="status" className="text-zinc-400">
                        {state.operation.notice || "Upload to this folder, then reference the file path in your CLI."}
                    </p>
                )}
            </footer>
        </>
    );
    return onClose === undefined ? (
        <section aria-label="Files" className="flex h-full min-h-0 flex-col overflow-auto">
            {content}
        </section>
    ) : (
        <FileExplorerPanel onClose={onClose}>{content}</FileExplorerPanel>
    );
}
