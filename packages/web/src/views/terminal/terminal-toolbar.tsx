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
    | {
          readonly kind: "embedded";
          readonly onReconnect: () => void;
          /** A phone's workspace types through one input sheet at the bottom of the screen. */
          readonly inputInSheet: boolean;
      }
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
        <header className="flex min-w-0 items-center gap-2 px-2 py-1.5 sm:px-3">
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
                    className="inline-flex min-h-10 min-w-10 shrink-0 items-center justify-center gap-1.5 rounded-full border-[1px] border-white bg-surface-subtle px-3.5 text-13 font-medium text-text-2 shadow-[0_2px_6px_rgba(23,30,36,0.08),0_10px_28px_rgba(23,30,36,0.14)] outline-none transition-colors duration-150 hover:text-foreground active:bg-fill-3 pointer-coarse:min-h-11 pointer-coarse:min-w-11 max-sm:px-0"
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
            <div
                className={
                    managementId === null
                        ? "flex flex-wrap items-center gap-x-3 pl-[50px] text-12 text-text-3 max-sm:hidden"
                        : "flex flex-wrap items-center gap-x-3 pl-[50px] text-12 text-text-3"
                }
            >
                <span className="max-sm:hidden">Shared terminal</span>
                {managementId === null ? null : (
                    <Link
                        to="/computer/$computerId"
                        params={{ computerId: managementId }}
                        className="flex min-h-8 items-center rounded-sm font-medium text-primary outline-none hover:underline"
                    >
                        Your terminals
                    </Link>
                )}
            </div>
            <RenameComputerDialog navigation={navigation} />
        </>
    );
}
