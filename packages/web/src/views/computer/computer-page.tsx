import type { ManagementState } from "@clayton/client";
import { List, Monitor, Plus, Share2, SquareTerminal, X } from "lucide-react";
import { useStore } from "zustand";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Notice } from "../../components/ui/notice.tsx";
import { SplitPanes } from "../../components/ui/split-panes.tsx";
import {
    type TerminalManagementStore,
    type WorkspacePane,
    type WorkspacePaneId,
    workspacePaneOptions,
} from "../../view-models/computer/terminal-management-store.ts";
import { FileExplorer } from "../terminal/file-explorer.tsx";
import { TerminalPage } from "../terminal/terminal-page.tsx";
import { AgentHistoryPanel } from "./agent-history-panel.tsx";
import { SharingDialog } from "./sharing-dialog.tsx";

export function ComputerPage({ store }: { readonly store: TerminalManagementStore }) {
    const phase = useStore(store, (state) => state.phase);
    const { open, showList, showProfiles, showSharing, setPane, revealFile, confirmClose, dismissDialog, run } =
        store.getState();
    if (phase.kind === "connecting") {
        return <Notice title="Connecting to the computer…" />;
    }
    if (phase.kind === "failed") {
        return <Notice title={phase.message} action={<Button onClick={open}>Try again</Button>} />;
    }

    const pending = phase.operation !== null;
    const closing = phase.dialog?.kind === "close" ? phase.dialog.id : null;
    const closeTarget = phase.list.terminals.find(({ id }) => id === closing);
    const terminalList = (pane: WorkspacePaneId) => (
        <TerminalList
            terminals={phase.list.terminals}
            selectedId={phase.selected[pane]?.id ?? null}
            pending={pending}
            onNew={() => showProfiles(pane)}
            onSelect={(id) => run({ action: "open", terminalId: id }, pane)}
            onClose={confirmClose}
        />
    );
    const paneContent = (id: WorkspacePaneId, pane: WorkspacePane) => {
        if (pane.kind === "files") {
            return <FileExplorer store={pane.store} />;
        }
        if (pane.kind !== "terminals") {
            return <AgentHistoryPanel store={pane.store} onRevealFile={(path) => revealFile(id, path)} />;
        }
        const selected = phase.selected[id];
        const terminal = phase.list.terminals.find(({ id }) => id === selected?.id);
        return (
            <div className="flex h-full min-h-0 flex-col">
                <div className="border-b border-white/10 px-2 py-1 sm:hidden">
                    <Button variant="secondary" onClick={() => showList(id)} disabled={pending}>
                        <List aria-hidden="true" className="size-4" />
                        Terminals
                    </Button>
                </div>
                <div className="hidden shrink-0 border-b border-white/10 sm:block">{terminalList(id)}</div>
                <div className="min-h-0 flex-1">
                    {selected === null || terminal === undefined ? (
                        <Notice
                            title={
                                phase.list.terminals.length === 0
                                    ? "No terminals yet."
                                    : "Select a terminal to open it."
                            }
                        />
                    ) : (
                        <TerminalPage
                            key={selected.id}
                            store={selected.store}
                            navigation={selected.navigation}
                            embeddedName={terminal.label}
                            onBrowseFiles={() => setPane(id === "first" ? "second" : "first", "files")}
                        />
                    )}
                </div>
            </div>
        );
    };
    const workspacePane = (id: WorkspacePaneId) => {
        const pane = phase.panes[id];
        const label = id === "first" ? "First pane" : "Second pane";
        return (
            <section id={`workspace-${id}`} aria-label={label} className="flex min-h-0 min-w-0 flex-col bg-[#0b0d10]">
                <div className="shrink-0 border-b border-white/10 px-3 py-1.5">
                    <select
                        aria-label={label}
                        className="min-h-9 rounded border border-white/15 bg-zinc-950 px-2 text-sm text-zinc-200 focus-visible:outline-emerald-400"
                        value={pane.kind}
                        onChange={(event) => {
                            const value = event.currentTarget.value;
                            const option = workspacePaneOptions.find(({ id }) => id === value);
                            if (option !== undefined) {
                                setPane(id, option.id);
                            }
                        }}
                    >
                        {workspacePaneOptions.map(({ id, label }) => (
                            <option key={id} value={id}>
                                {label}
                            </option>
                        ))}
                    </select>
                </div>
                <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{paneContent(id, pane)}</div>
            </section>
        );
    };
    return (
        <div className="flex h-dvh flex-col bg-[#0b0d10] text-zinc-200">
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#101317] px-3 py-1.5">
                <h1 className="flex min-w-0 items-center gap-2 text-sm font-medium text-zinc-100">
                    <Monitor aria-hidden="true" className="size-4 shrink-0 text-zinc-400" />
                    Computer workspace
                </h1>
                <Button variant="secondary" onClick={showSharing}>
                    <Share2 aria-hidden="true" className="size-4" />
                    Share computer
                </Button>
            </header>
            {phase.problem === null ? null : (
                <p role="alert" className="px-3 py-2 text-sm text-amber-200">
                    {phase.problem}
                </p>
            )}
            <SplitPanes first={workspacePane("first")} second={workspacePane("second")} />
            {phase.dialog?.kind === "list" ? (
                <Dialog
                    title="Terminals"
                    description="Switch to a running terminal or start another."
                    onClose={dismissDialog}
                >
                    {terminalList(phase.dialog.pane)}
                </Dialog>
            ) : null}
            {phase.dialog?.kind === "sharing" ? (
                <SharingDialog
                    store={phase.dialog.store}
                    onClose={dismissDialog}
                    sharesHistory={phase.list.fileHome !== undefined}
                />
            ) : null}
            {phase.dialog?.kind === "new" ||
            phase.dialog?.kind === "detecting-shells" ||
            phase.dialog?.kind === "shell-probe-failed" ||
            phase.dialog?.kind === "shell-probe-unsupported" ? (
                <Dialog
                    title="New terminal"
                    description="Choose a shell installed on this computer."
                    onClose={dismissDialog}
                >
                    {phase.dialog.kind === "detecting-shells" ? (
                        <p role="status">Checking installed shells…</p>
                    ) : phase.dialog.kind === "shell-probe-unsupported" ? (
                        <p>
                            Update Clayton on this computer with <code>npx @portalcrew/clayton@latest restart</code>.
                        </p>
                    ) : phase.dialog.kind === "shell-probe-failed" ? (
                        <div>
                            <p>Could not check installed shells.</p>
                            <Button
                                variant="secondary"
                                onClick={() =>
                                    showProfiles(
                                        phase.dialog?.kind === "shell-probe-failed" ? phase.dialog.pane : "first",
                                    )
                                }
                            >
                                Try again
                            </Button>
                        </div>
                    ) : phase.dialog.choices.length === 0 ? (
                        <p>No supported shells were detected.</p>
                    ) : (
                        <div className="grid gap-2">
                            {phase.dialog.choices.map(({ id, label, request }) => (
                                <Button key={id} variant="secondary" onClick={() => run(request)}>
                                    {label}
                                </Button>
                            ))}
                        </div>
                    )}
                </Dialog>
            ) : null}
            {closeTarget === undefined ? null : (
                <Dialog
                    title={`Close ${closeTarget.label}?`}
                    description="This ends the processes running in this terminal and disconnects its viewers."
                    onClose={dismissDialog}
                >
                    <div className="flex justify-end gap-2">
                        <Button variant="secondary" onClick={dismissDialog}>
                            Cancel
                        </Button>
                        <Button variant="danger" onClick={() => run({ action: "close", terminalId: closeTarget.id })}>
                            Close terminal
                        </Button>
                    </div>
                </Dialog>
            )}
        </div>
    );
}

function TerminalList({
    terminals,
    selectedId,
    pending,
    onNew,
    onSelect,
    onClose,
}: {
    readonly terminals: ManagementState["terminals"];
    readonly selectedId: string | null;
    readonly pending: boolean;
    readonly onNew: () => void;
    readonly onSelect: (id: string) => void;
    readonly onClose: (id: string) => void;
}) {
    return (
        <div className="flex min-h-0 flex-col gap-2 p-2">
            <Button variant="secondary" className="w-full justify-start" onClick={onNew} disabled={pending}>
                <Plus aria-hidden="true" className="size-4" />
                New terminal
            </Button>
            <nav aria-label="Terminals" className="flex max-h-24 flex-wrap gap-1 overflow-auto">
                {terminals.map(({ id, label }) => (
                    <div key={id} className="flex min-w-0 rounded-lg">
                        <button
                            type="button"
                            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-sm outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 aria-pressed:bg-emerald-400/15 aria-pressed:text-emerald-200"
                            aria-pressed={selectedId === id}
                            disabled={pending}
                            title={label}
                            onClick={() => onSelect(id)}
                        >
                            <SquareTerminal aria-hidden="true" className="size-4 shrink-0" />
                            <span className="truncate">{label}</span>
                        </button>
                        <button
                            type="button"
                            className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-zinc-400 outline-none hover:bg-white/10 hover:text-zinc-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400"
                            aria-label={`Close ${label}`}
                            disabled={pending}
                            onClick={() => onClose(id)}
                        >
                            <X aria-hidden="true" className="size-4" />
                        </button>
                    </div>
                ))}
            </nav>
        </div>
    );
}
