import type { ManagementState } from "@clayton/client";
import { type LucideIcon, Pencil, Plus, Share2, SquareTerminal, X } from "lucide-react";
import { useStore } from "zustand";
import { NameForm } from "../../components/terminal/name-form.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Notice } from "../../components/ui/notice.tsx";
import { SplitPanes } from "../../components/ui/split-panes.tsx";
import { historyAgents } from "../../view-models/computer/history-agents.ts";
import {
    type TerminalManagementStore,
    type WorkspacePane,
    type WorkspacePaneId,
    workspacePaneOptions,
} from "../../view-models/computer/terminal-management-store.ts";
import { currentComputerName } from "../../view-models/terminal/computer-navigation-store.ts";
import { ComputerMenu } from "../terminal/computer-menu.tsx";
import { DevicesDialog } from "../terminal/devices-dialog.tsx";
import { FileExplorer } from "../terminal/file-explorer.tsx";
import { RenameComputerDialog } from "../terminal/rename-computer-dialog.tsx";
import { TerminalPage } from "../terminal/terminal-page.tsx";
import { AgentCatalogPanel } from "./agent-catalog-panel.tsx";
import { AgentHistoryPanel } from "./agent-history-panel.tsx";
import { SharingDialog } from "./sharing-dialog.tsx";

export function ComputerPage({ store }: { readonly store: TerminalManagementStore }) {
    const computer = useStore(store.getState().navigation);
    const phase = useStore(store, (state) => state.phase);
    const openedAgents = useStore(store, (state) => state.openedAgents);
    const options = [...workspacePaneOptions, ...openedAgents.map((id) => ({ id, label: historyAgents[id].label }))];
    const {
        open,
        openTerminal,
        showList,
        showProfiles,
        navigation,
        showDevices,
        showSharing,
        setPane,
        openAgent,
        revealFile,
        startRename,
        saveName,
        confirmClose,
        dismissDialog,
        run,
    } = store.getState();
    if (phase.kind === "connecting") {
        return <Notice title="Connecting to the computer…" />;
    }
    if (phase.kind === "failed") {
        return <Notice title={phase.message} action={<Button onClick={open}>Try again</Button>} />;
    }

    const reconnecting = phase.link === "reconnecting";
    const pending = reconnecting || phase.operation !== null;
    const terminalOptions = phase.list.terminals.map(({ id, label }) => ({ id, label, value: `terminal:${id}` }));
    const closing = phase.dialog?.kind === "close" ? phase.dialog.id : null;
    const closeTarget = phase.list.terminals.find(({ id }) => id === closing);
    const renaming = phase.dialog?.kind === "rename" ? phase.dialog : null;
    const renameTarget = phase.list.terminals.find(({ id }) => id === renaming?.id);
    const paneContent = (id: WorkspacePaneId, pane: WorkspacePane) => {
        if (pane.kind === "files") {
            return <FileExplorer store={pane.store} />;
        }
        if (pane.kind === "agents") {
            return <AgentCatalogPanel store={pane.store} onSelect={(agent) => openAgent(id, agent)} />;
        }
        if (pane.kind !== "terminals") {
            return <AgentHistoryPanel store={pane.store} onRevealFile={(path) => revealFile(id, path)} />;
        }
        const selected = phase.selected[id];
        if (selected === null) {
            return (
                <TerminalList
                    terminals={phase.list.terminals}
                    pending={pending}
                    onSelect={(terminalId) => openTerminal(id, terminalId)}
                    onRename={startRename}
                    onClose={confirmClose}
                />
            );
        }
        return (
            <TerminalPage
                key={selected.id}
                store={selected.store}
                presentation={{
                    kind: "embedded",
                    onReconnect: () => openTerminal(id, selected.id),
                }}
            />
        );
    };
    const workspacePane = (id: WorkspacePaneId) => {
        const pane = phase.panes[id];
        const selected = pane.kind === "terminals" ? phase.selected[id] : null;
        const label = id === "first" ? "First pane" : "Second pane";
        return (
            <section id={`workspace-${id}`} aria-label={label} className="flex min-h-0 min-w-0 flex-col bg-[#0b0d10]">
                <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-3 py-1.5">
                    <select
                        aria-label={label}
                        className="min-h-9 min-w-0 rounded border border-white/15 bg-zinc-950 px-2 text-sm text-zinc-200 focus-visible:outline-emerald-400"
                        value={selected === null ? pane.kind : `terminal:${selected.id}`}
                        onChange={(event) => {
                            const value = event.currentTarget.value;
                            if (value === "terminals") {
                                showList(id);
                                return;
                            }
                            const option = options.find(({ id }) => id === value);
                            if (option !== undefined) {
                                setPane(id, option.id);
                                return;
                            }
                            const terminal = terminalOptions.find((option) => option.value === value);
                            if (terminal !== undefined) {
                                openTerminal(id, terminal.id);
                            }
                        }}
                    >
                        {options.map(({ id, label }) => (
                            <option key={id} value={id}>
                                {label}
                            </option>
                        ))}
                        {terminalOptions.map(({ id, label, value }) => (
                            <option key={id} value={value} disabled={pending}>
                                {label}
                            </option>
                        ))}
                    </select>
                    {selected === null ? null : (
                        <TerminalAction
                            label="Rename terminal"
                            icon={Pencil}
                            onClick={() => startRename(selected.id)}
                        />
                    )}
                    {pane.kind === "terminals" && selected === null ? (
                        <Button
                            variant="secondary"
                            className="ml-auto shrink-0 whitespace-nowrap"
                            onClick={() => showProfiles(id)}
                            disabled={pending}
                        >
                            <Plus aria-hidden="true" className="size-4" />
                            New terminal
                        </Button>
                    ) : null}
                </div>
                <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{paneContent(id, pane)}</div>
            </section>
        );
    };
    return (
        <div className="flex h-dvh flex-col bg-[#0b0d10] text-zinc-200">
            <header className="flex shrink-0 items-center gap-2 border-b border-white/10 bg-[#101317] px-3 py-1.5">
                <h1 className="sr-only">Computer workspace</h1>
                <div className="min-w-0 flex-1">
                    <ComputerMenu
                        computerId={computer.computerId}
                        name={currentComputerName(computer)}
                        computers={computer.computers}
                        status={null}
                        terminalTitle={null}
                        destination="/computer/$computerId"
                        onRefresh={computer.refresh}
                        onRename={computer.startRename}
                        onDevices={showDevices}
                    />
                </div>
                <Button variant="secondary" onClick={showSharing} disabled={reconnecting}>
                    <Share2 aria-hidden="true" className="size-4" />
                    Share computer
                </Button>
            </header>
            {reconnecting && (
                <p role="status" className="shrink-0 border-b border-white/10 px-3 py-2 text-sm text-amber-200">
                    Reconnecting to the computer…
                </p>
            )}
            {phase.problem === null ? null : (
                <p role="alert" className="px-3 py-2 text-sm text-amber-200">
                    {phase.problem}
                </p>
            )}
            <SplitPanes first={workspacePane("first")} second={workspacePane("second")} />
            {renaming === null || renameTarget === undefined ? null : (
                <Dialog
                    title="Rename terminal"
                    description="The name is saved in this browser."
                    onClose={dismissDialog}
                >
                    <NameForm
                        label="Terminal name"
                        name={renameTarget.label}
                        problem={renaming.problem}
                        onSave={saveName}
                        onCancel={dismissDialog}
                    />
                </Dialog>
            )}
            <RenameComputerDialog navigation={navigation} />
            {phase.dialog?.kind === "devices" ? (
                <DevicesDialog store={phase.dialog.store} onClose={dismissDialog} />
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
    pending,
    onSelect,
    onRename,
    onClose,
}: {
    readonly terminals: ManagementState["terminals"];
    readonly pending: boolean;
    readonly onSelect: (id: string) => void;
    readonly onRename: (id: string) => void;
    readonly onClose: (id: string) => void;
}) {
    return (
        <div className="h-full overflow-auto p-3">
            {terminals.length === 0 ? <p className="py-4 text-sm text-zinc-400">No terminals yet.</p> : null}
            <nav aria-label="Terminals" className="divide-y divide-white/10">
                {terminals.map(({ id, label }) => (
                    <div key={id} className="flex min-w-0 items-center gap-1 py-1">
                        <button
                            type="button"
                            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-sm outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400"
                            disabled={pending}
                            title={label}
                            onClick={() => onSelect(id)}
                        >
                            <SquareTerminal aria-hidden="true" className="size-4 shrink-0" />
                            <span className="truncate">{label}</span>
                        </button>
                        <TerminalAction label={`Rename ${label}`} icon={Pencil} onClick={() => onRename(id)} />
                        <TerminalAction
                            label={`Close ${label}`}
                            icon={X}
                            disabled={pending}
                            onClick={() => onClose(id)}
                        />
                    </div>
                ))}
            </nav>
        </div>
    );
}

function TerminalAction({
    label,
    icon: Icon,
    onClick,
    disabled,
}: {
    readonly label: string;
    readonly icon: LucideIcon;
    readonly onClick: () => void;
    readonly disabled?: boolean;
}) {
    return (
        <button
            type="button"
            aria-label={label}
            title={label}
            className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-zinc-400 outline-none hover:bg-white/10 hover:text-zinc-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400"
            disabled={disabled}
            onClick={onClick}
        >
            <Icon aria-hidden="true" className="size-4" />
        </button>
    );
}
