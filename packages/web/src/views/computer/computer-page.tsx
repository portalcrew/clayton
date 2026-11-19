import type { ManagementState } from "@clayton/client";
import { type LucideIcon, Pencil, Plus, Share2, SquareTerminal, X } from "lucide-react";
import { useStore } from "zustand";
import { NameForm } from "../../components/terminal/name-form.tsx";
import { Alert } from "../../components/ui/alert.tsx";
import { Button, iconButtonClassName } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Notice } from "../../components/ui/notice.tsx";
import { SplitPanes } from "../../components/ui/split-panes.tsx";
import { NarrowScreen } from "../../components/utils/narrow-screen.tsx";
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
        return <Notice title="Connecting to the computer…" pending />;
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
    const computerMenu = (compact: boolean) => (
        <ComputerMenu
            compact={compact}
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
    );
    const shareButton = (
        <Button
            variant="secondary"
            onClick={showSharing}
            disabled={reconnecting}
            className="max-sm:size-11 max-sm:px-0"
        >
            <Share2 aria-hidden="true" className="size-4" />
            <span className="max-sm:sr-only">Share computer</span>
        </Button>
    );
    const workspacePane = (id: WorkspacePaneId, narrow: boolean) => {
        const pane = phase.panes[id];
        const selected = pane.kind === "terminals" ? phase.selected[id] : null;
        const label = id === "first" ? "First pane" : "Second pane";
        return (
            <section
                id={`workspace-${id}`}
                aria-label={label}
                className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md bg-background shadow-module max-sm:rounded-none max-sm:shadow-none"
            >
                <div className="flex shrink-0 items-center gap-1 px-2 pt-2 max-sm:px-1 max-sm:pt-1">
                    <select
                        aria-label={label}
                        className="select-chevron min-h-9 min-w-0 cursor-pointer appearance-none rounded-full border-0 bg-fill-2 py-0 pr-8 pl-3.5 text-13 font-medium text-foreground transition-colors duration-150 hover:bg-fill-3 pointer-coarse:min-h-11"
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
                            className="ml-auto shrink-0 whitespace-nowrap max-sm:size-11 max-sm:px-0"
                            onClick={() => showProfiles(id)}
                            disabled={pending}
                        >
                            <Plus aria-hidden="true" className="size-4" />
                            <span className="max-sm:sr-only">New terminal</span>
                        </Button>
                    ) : null}
                    {narrow && id === "first" ? (
                        // A phone has no room for a header row above the panes, so the computer controls sit here.
                        <div
                            className={
                                pane.kind === "terminals" && selected === null
                                    ? "flex shrink-0 items-center gap-1"
                                    : "ml-auto flex shrink-0 items-center gap-1"
                            }
                        >
                            {computerMenu(true)}
                            {shareButton}
                        </div>
                    ) : null}
                </div>
                <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{paneContent(id, pane)}</div>
            </section>
        );
    };
    return (
        <NarrowScreen>
            {(narrow) => (
                <div className="flex h-dvh flex-col bg-sidebar text-foreground">
                    <h1 className="sr-only">Computer workspace</h1>
                    {narrow ? null : (
                        <header className="flex shrink-0 items-center gap-2 px-2 py-1.5 sm:px-3">
                            <div className="min-w-0 flex-1">{computerMenu(false)}</div>
                            {shareButton}
                        </header>
                    )}
                    {reconnecting && (
                        <Alert tone="warning" role="status" className="mx-2 mb-2 shrink-0 sm:mx-3">
                            Reconnecting to the computer…
                        </Alert>
                    )}
                    {phase.problem === null ? null : (
                        <Alert tone="warning" role="alert" className="mx-2 mb-2 shrink-0 sm:mx-3">
                            {phase.problem}
                        </Alert>
                    )}
                    <div className="flex min-h-0 flex-1 px-2 pb-2 max-sm:px-0 max-sm:pb-0 sm:px-3 sm:pb-3">
                        <SplitPanes first={workspacePane("first", narrow)} second={workspacePane("second", narrow)} />
                    </div>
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
                                <p role="status" className="text-13 text-text-3">
                                    Checking installed shells…
                                </p>
                            ) : phase.dialog.kind === "shell-probe-unsupported" ? (
                                <p className="text-13 text-text-2">
                                    Update Clayton on this computer with{" "}
                                    <code className="font-mono text-12 text-foreground">
                                        npx @portalcrew/clayton@latest restart
                                    </code>
                                    .
                                </p>
                            ) : phase.dialog.kind === "shell-probe-failed" ? (
                                <div className="space-y-3">
                                    <p className="text-13 text-destructive">Could not check installed shells.</p>
                                    <Button
                                        variant="secondary"
                                        onClick={() =>
                                            showProfiles(
                                                phase.dialog?.kind === "shell-probe-failed"
                                                    ? phase.dialog.pane
                                                    : "first",
                                            )
                                        }
                                    >
                                        Try again
                                    </Button>
                                </div>
                            ) : phase.dialog.choices.length === 0 ? (
                                <p className="text-13 text-text-3">No supported shells were detected.</p>
                            ) : (
                                <div className="grid gap-0.5">
                                    {phase.dialog.choices.map(({ id, label, request }) => (
                                        <button
                                            key={id}
                                            type="button"
                                            className="flex min-h-10 items-center gap-2.5 rounded-[16px] px-3 text-left text-14 font-medium text-text-2 outline-none transition-colors duration-150 hover:bg-fill-2 hover:text-foreground active:bg-fill-3 pointer-coarse:min-h-11"
                                            onClick={() => run(request)}
                                        >
                                            <SquareTerminal
                                                aria-hidden="true"
                                                className="size-4 shrink-0 text-text-3"
                                            />
                                            {label}
                                        </button>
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
                                <Button
                                    variant="danger"
                                    onClick={() => run({ action: "close", terminalId: closeTarget.id })}
                                >
                                    Close terminal
                                </Button>
                            </div>
                        </Dialog>
                    )}
                </div>
            )}
        </NarrowScreen>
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
        <div className="h-full overflow-auto px-2 py-2">
            {terminals.length === 0 ? <p className="px-3 py-4 text-13 text-text-3">No terminals yet.</p> : null}
            <nav aria-label="Terminals" className="space-y-0.5">
                {terminals.map(({ id, label }) => (
                    <div
                        key={id}
                        className="group/row flex min-w-0 items-center gap-0.5 rounded-[16px] pr-1 transition-colors duration-150 hover:bg-fill-2"
                    >
                        <button
                            type="button"
                            className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-[16px] px-3 text-left text-14 font-medium text-text-2 outline-none group-hover/row:text-foreground disabled:opacity-50 pointer-coarse:min-h-11"
                            disabled={pending}
                            title={label}
                            onClick={() => onSelect(id)}
                        >
                            <SquareTerminal aria-hidden="true" className="size-4 shrink-0 text-text-3" />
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
            className={iconButtonClassName}
            disabled={disabled}
            onClick={onClick}
        >
            <Icon aria-hidden="true" />
        </button>
    );
}
