import { Link } from "@tanstack/react-router";
import { FolderOpen, MessageSquareText, Monitor, Share2 } from "lucide-react";
import type { ReactNode } from "react";
import { useStore } from "zustand";
import { ComputerNameForm } from "../../components/terminal/computer-name-form.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import {
    type ComputerNavigationStore,
    currentComputerName,
} from "../../view-models/terminal/computer-navigation-store.ts";
import type { DeviceAccessView, TerminalPhase } from "../../view-models/terminal/terminal-store.ts";
import { ComputerMenu } from "./computer-menu.tsx";
import { StatusBadge } from "./terminal-status.tsx";

export function TerminalToolbar({
    navigation,
    embeddedName,
    managementId,
    phase,
    access,
    composerOpen,
    onToggleComposer,
    onShare,
    onDevices,
    onFiles,
}: {
    readonly navigation: ComputerNavigationStore;
    readonly embeddedName?: string;
    readonly managementId: string | null;
    readonly phase: TerminalPhase;
    readonly access: DeviceAccessView;
    readonly composerOpen: boolean;
    readonly onToggleComposer: () => void;
    readonly onShare: () => void;
    readonly onDevices: () => void;
    readonly onFiles: () => void;
}) {
    const computer = useStore(navigation);
    const name = currentComputerName(computer);
    const { refresh, startRename, cancelRename, saveName } = navigation.getState();
    const typing = phase.kind === "live" && phase.exitCode === null;
    return (
        <>
            <header className="flex min-w-0 items-center gap-2 border-b border-white/10 px-2 py-1 text-sm sm:px-3">
                <div className="min-w-0 flex-1">
                    {embeddedName === undefined ? (
                        <ComputerMenu
                            computerId={computer.computerId}
                            name={name}
                            computers={computer.computers}
                            status={<StatusBadge phase={phase} />}
                            terminalTitle={phase.kind === "live" && phase.title !== "" ? phase.title : null}
                            onRefresh={refresh}
                            onRename={startRename}
                            onDevices={access.kind === "held" ? onDevices : null}
                        />
                    ) : (
                        <div className="flex items-center gap-2">
                            <span>{embeddedName}</span>
                            <StatusBadge phase={phase} />
                        </div>
                    )}
                    {embeddedName === undefined ? (
                        <div className="flex flex-wrap items-center gap-x-3 px-2 text-xs text-zinc-400">
                            <span>Shared terminal</span>
                            {managementId === null ? null : (
                                <Link
                                    to="/computer/$computerId"
                                    params={{ computerId: managementId }}
                                    className="flex min-h-8 items-center rounded-sm text-emerald-300 underline outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                                >
                                    Your terminals
                                </Link>
                            )}
                        </div>
                    ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    {typing ? (
                        <HeaderButton label="Files" onClick={onFiles}>
                            <FolderOpen aria-hidden="true" className="size-4" />
                        </HeaderButton>
                    ) : null}
                    {typing ? (
                        <HeaderButton label="Compose" pressed={composerOpen} onClick={onToggleComposer}>
                            <MessageSquareText aria-hidden="true" className="size-4" />
                        </HeaderButton>
                    ) : null}
                    {access.kind === "held" && embeddedName !== undefined ? (
                        <HeaderButton label="Devices" onClick={onDevices}>
                            <Monitor aria-hidden="true" className="size-4" />
                        </HeaderButton>
                    ) : null}
                    {access.kind === "held" ? (
                        <HeaderButton label="Share" onClick={onShare}>
                            <Share2 aria-hidden="true" className="size-4" />
                        </HeaderButton>
                    ) : null}
                </div>
            </header>
            {computer.phase.kind === "renaming" ? (
                <Dialog
                    title="Name this computer"
                    description="This name is saved only in this browser. It does not change access to the computer."
                    onClose={cancelRename}
                >
                    <ComputerNameForm
                        name={name}
                        problem={computer.phase.problem}
                        onSave={saveName}
                        onCancel={cancelRename}
                    />
                </Dialog>
            ) : null}
        </>
    );
}

function HeaderButton({
    label,
    onClick,
    pressed,
    children,
}: {
    readonly label: string;
    readonly onClick: () => void;
    readonly pressed?: boolean;
    readonly children: ReactNode;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-pressed={pressed}
            title={label}
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-3 text-zinc-300 outline-none hover:bg-white/10 hover:text-zinc-50 focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
            {children}
            <span className="max-sm:sr-only">{label}</span>
        </button>
    );
}
