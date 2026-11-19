import { Link } from "@tanstack/react-router";
import { FolderOpen } from "lucide-react";
import { useStore } from "zustand";
import {
    type ComputerNavigationStore,
    currentComputerName,
} from "../../view-models/terminal/computer-navigation-store.ts";
import type { DeviceAccessView, TerminalPhase } from "../../view-models/terminal/terminal-store.ts";
import { ComputerMenu } from "./computer-menu.tsx";
import { RenameComputerDialog } from "./rename-computer-dialog.tsx";
import { StatusBadge } from "./terminal-status.tsx";

export type TerminalPresentation =
    | { readonly kind: "embedded"; readonly onReconnect: () => void }
    | {
          readonly kind: "standalone";
          readonly navigation: ComputerNavigationStore;
          readonly managementId: string | null;
      };

export function TerminalToolbar({
    presentation,
    phase,
    access,
    onDevices,
    onFiles,
}: {
    readonly presentation: Extract<TerminalPresentation, { kind: "standalone" }>;
    readonly phase: TerminalPhase;
    readonly access: DeviceAccessView;
    readonly onDevices: () => void;
    readonly onFiles: () => void;
}) {
    return (
        <header className="flex min-w-0 items-center gap-2 border-b border-white/10 px-2 py-1 text-sm sm:px-3">
            <div className="min-w-0 flex-1">
                <SharedTerminalMenu
                    presentation={presentation}
                    phase={phase}
                    onDevices={access.kind === "held" ? onDevices : null}
                />
            </div>
            {phase.kind === "live" && phase.exitCode === null ? (
                <button
                    type="button"
                    onClick={onFiles}
                    title="Files"
                    className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-zinc-300 outline-none hover:bg-white/10 hover:text-zinc-50 focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                    <FolderOpen aria-hidden="true" className="size-4" />
                    <span className="max-sm:sr-only">Files</span>
                </button>
            ) : null}
        </header>
    );
}

function SharedTerminalMenu({
    presentation: { navigation, managementId },
    phase,
    onDevices,
}: {
    readonly presentation: Extract<TerminalPresentation, { kind: "standalone" }>;
    readonly phase: TerminalPhase;
    readonly onDevices: (() => void) | null;
}) {
    const computer = useStore(navigation);
    return (
        <>
            <ComputerMenu
                computerId={computer.computerId}
                name={currentComputerName(computer)}
                computers={computer.computers}
                status={<StatusBadge phase={phase} />}
                terminalTitle={phase.kind === "live" && phase.title !== "" ? phase.title : null}
                onRefresh={computer.refresh}
                onRename={computer.startRename}
                onDevices={onDevices}
            />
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
            <RenameComputerDialog navigation={navigation} />
        </>
    );
}
