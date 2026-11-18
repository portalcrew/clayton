import type { ManagementState } from "@clayton/client";
import { List, Plus, Share2, SquareTerminal, X } from "lucide-react";
import { useStore } from "zustand";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Notice } from "../../components/ui/notice.tsx";
import type { TerminalManagementStore } from "../../view-models/computer/terminal-management-store.ts";
import { TerminalPage } from "../terminal/terminal-page.tsx";
import { AgentHistoryDialog } from "./agent-history-dialog.tsx";
import { SharingDialog } from "./sharing-dialog.tsx";

export function ComputerPage({ store }: { readonly store: TerminalManagementStore }) {
    const phase = useStore(store, (state) => state.phase);
    const { open, showList, showProfiles, showSharing, showHistory, confirmClose, dismissDialog, run } =
        store.getState();
    if (phase.kind === "connecting") {
        return <Notice title="Connecting to the computer…" />;
    }
    if (phase.kind === "failed") {
        return <Notice title={phase.message} action={<Button onClick={open}>Try again</Button>} />;
    }

    const pending = phase.operation !== null;
    const opening = phase.operation !== null && phase.operation.action !== "close";
    const selected = phase.list.terminals.find(({ id }) => id === phase.selected?.id);
    const closing = phase.dialog?.kind === "close" ? phase.dialog.id : null;
    const closeTarget = phase.list.terminals.find(({ id }) => id === closing);
    const terminalList = (
        <TerminalList
            terminals={phase.list.terminals}
            selectedId={selected?.id ?? null}
            pending={pending}
            onNew={showProfiles}
            onShare={showSharing}
            onSelect={(id) => run({ action: "open", terminalId: id })}
            onClose={confirmClose}
        />
    );
    const historyButton =
        (phase.list.historyRoots?.length ?? 0) === 0 ? null : (
            <Button variant="secondary" onClick={showHistory}>
                Agents
            </Button>
        );
    return (
        <div className="flex h-dvh bg-[#0b0d10] text-zinc-200">
            <aside className="hidden w-60 shrink-0 flex-col border-r border-white/10 bg-white/2 sm:flex lg:w-72">
                <h1 className="px-4 pt-4 pb-2 text-sm font-semibold">Terminals</h1>
                {terminalList}
            </aside>
            <div className="flex min-w-0 flex-1 flex-col">
                <header
                    className={
                        historyButton === null
                            ? "flex shrink-0 items-center gap-3 border-b border-white/10 px-3 py-1.5 sm:hidden"
                            : "flex shrink-0 items-center gap-3 border-b border-white/10 px-3 py-1.5"
                    }
                >
                    <Button className="sm:hidden" variant="secondary" onClick={showList} disabled={pending}>
                        <List aria-hidden="true" className="size-4" />
                        Terminals
                    </Button>
                    {historyButton}
                </header>
                {phase.problem === null ? null : (
                    <p role="alert" className="px-3 py-2 text-sm text-amber-200">
                        {phase.problem}
                    </p>
                )}
                <div className="min-h-0 flex-1">
                    {opening ? (
                        <Notice title="Opening terminal…" />
                    ) : phase.selected === null || selected === undefined ? (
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
                            store={phase.selected.store}
                            navigation={phase.selected.navigation}
                            embeddedName={selected.label}
                        />
                    )}
                </div>
            </div>
            {phase.dialog?.kind === "list" ? (
                <Dialog
                    title="Terminals"
                    description="Switch to a running terminal or start another."
                    onClose={dismissDialog}
                >
                    {terminalList}
                </Dialog>
            ) : null}
            {phase.dialog?.kind === "agent-history" ? (
                <AgentHistoryDialog store={phase.dialog.store} onClose={dismissDialog} />
            ) : null}
            {phase.dialog?.kind === "sharing" ? (
                <SharingDialog
                    store={phase.dialog.store}
                    onClose={dismissDialog}
                    sharesHistory={historyButton !== null}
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
                            <Button variant="secondary" onClick={showProfiles}>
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
    onShare,
    onSelect,
    onClose,
}: {
    readonly terminals: ManagementState["terminals"];
    readonly selectedId: string | null;
    readonly pending: boolean;
    readonly onNew: () => void;
    readonly onShare: () => void;
    readonly onSelect: (id: string) => void;
    readonly onClose: (id: string) => void;
}) {
    return (
        <div className="flex min-h-0 flex-col gap-2 p-2">
            <Button variant="secondary" className="w-full justify-start" onClick={onNew} disabled={pending}>
                <Plus aria-hidden="true" className="size-4" />
                New terminal
            </Button>
            <Button variant="secondary" className="w-full justify-start" onClick={onShare} disabled={pending}>
                <Share2 aria-hidden="true" className="size-4" />
                Share computer
            </Button>
            <nav aria-label="Terminals" className="min-h-0 space-y-1 overflow-y-auto">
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
