import type { ProgramStatus } from "@clayton/client";
import { MessageSquareText, Share2 } from "lucide-react";
import type { ReactNode } from "react";
import { useStore } from "zustand";
import { ComposeBar } from "../../components/terminal/compose-bar.tsx";
import { ComputerMenu } from "../../components/terminal/computer-menu.tsx";
import { ComputerNameForm } from "../../components/terminal/computer-name-form.tsx";
import { KeyBar } from "../../components/terminal/key-bar.tsx";
import { TerminalSurface, type TerminalSurfaceProps } from "../../components/terminal/terminal-surface.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Notice } from "../../components/ui/notice.tsx";
import { cn } from "../../components/utils/class-names.ts";
import { formatMoment } from "../../components/utils/time.ts";
import type { ComputerNavigationStore } from "../../view-models/terminal/computer-navigation-store.ts";
import type {
    DeviceAccessView,
    TerminalPanel,
    TerminalPhase,
    TerminalStore,
} from "../../view-models/terminal/terminal-store.ts";
import { DevicesDialog } from "./devices-dialog.tsx";
import { SharingDialog } from "./sharing-dialog.tsx";

export function TerminalPage({
    store,
    navigation,
}: {
    readonly store: TerminalStore;
    readonly navigation: ComputerNavigationStore;
}) {
    const computer = useStore(navigation);
    const { refresh, startRename, cancelRename, saveName } = navigation.getState();
    const phase = useStore(store, (state) => state.phase);
    const access = useStore(store, (state) => state.access);
    const panel = useStore(store, (state) => state.panel);
    const composer = useStore(store, (state) => state.composer);
    // Actions are stable for the store's lifetime; only state drives rendering.
    const {
        input,
        retry,
        bindSink,
        viewportSize,
        openSharing,
        openDevices,
        closePanel,
        toggleComposer,
        sendComposed,
        confirmComposed,
        cancelComposed,
    } = store.getState();
    const typing = phase.kind === "live" && phase.exitCode === null;
    return (
        <div className="flex h-dvh flex-col bg-[#0b0d10] text-zinc-200">
            <header className="flex min-w-0 items-center gap-2 border-b border-white/10 px-2 py-1 text-sm sm:px-3">
                <div className="min-w-0 flex-1">
                    <ComputerMenu
                        computerId={computer.computerId}
                        name={computer.currentName}
                        computers={computer.computers}
                        status={<StatusBadge phase={phase} />}
                        terminalTitle={phase.kind === "live" && phase.title !== "" ? phase.title : null}
                        onRefresh={refresh}
                        onRename={startRename}
                        onDevices={access.kind === "held" ? openDevices : null}
                    />
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    {typing ? (
                        <HeaderButton label="Compose" pressed={composer.open} onClick={toggleComposer}>
                            <MessageSquareText aria-hidden="true" className="size-4" />
                        </HeaderButton>
                    ) : null}
                    {access.kind === "held" ? (
                        <HeaderButton label="Share" onClick={openSharing}>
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
                        name={computer.currentName}
                        problem={computer.phase.problem}
                        onSave={saveName}
                        onCancel={cancelRename}
                    />
                </Dialog>
            ) : null}
            <AccessReminder access={access} />
            <main className="min-h-0 flex-1">
                <PhaseContent
                    phase={phase}
                    onRetry={retry}
                    surface={{ bindSink, onInput: input, onViewportSize: viewportSize }}
                />
            </main>
            {typing && phase.programStatus.state === "blocked" ? <ProgramWaiting status={phase.programStatus} /> : null}
            {typing && composer.confirmation.kind === "lines" ? (
                <LinesConfirmation
                    lines={composer.confirmation.lines}
                    onConfirm={confirmComposed}
                    onCancel={cancelComposed}
                />
            ) : null}
            {typing && composer.open ? <ComposeBar onSend={sendComposed} className="border-t border-white/10" /> : null}
            {typing ? <KeyBar onKey={input} className="border-t border-white/10" /> : null}
            <PanelDialog panel={panel} onClose={closePanel} />
        </div>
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

function LinesConfirmation({
    lines,
    onConfirm,
    onCancel,
}: {
    readonly lines: readonly string[];
    readonly onConfirm: () => void;
    readonly onCancel: () => void;
}) {
    return (
        <section
            aria-label="Confirm sending lines"
            className="space-y-2 border-t border-amber-400/20 bg-amber-400/10 px-3 py-2 text-sm text-amber-100"
        >
            <p>
                This program does not accept pasted text, so each of these {lines.length} lines runs on its own, as if
                typed and entered one after another.
            </p>
            <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={onCancel}>
                    Keep editing
                </Button>
                <Button onClick={onConfirm}>Send {lines.length} lines</Button>
            </div>
        </section>
    );
}

function AccessReminder({ access }: { readonly access: DeviceAccessView }) {
    if (access.kind !== "held" || !access.ending) {
        return null;
    }
    return (
        <p role="status" className="border-b border-amber-400/20 bg-amber-400/10 px-3 py-2 text-sm text-amber-200">
            Access on this device ends {formatMoment(access.until)}. To keep using this terminal, ask for a new link.
        </p>
    );
}

function PanelDialog({ panel, onClose }: { readonly panel: TerminalPanel; readonly onClose: () => void }) {
    switch (panel.kind) {
        case "none":
            return null;
        case "sharing":
            return <SharingDialog store={panel.store} onClose={onClose} />;
        case "devices":
            return <DevicesDialog store={panel.store} onClose={onClose} />;
        default:
            return panel satisfies never;
    }
}

function PhaseContent({
    phase,
    surface,
    onRetry,
}: {
    readonly phase: TerminalPhase;
    readonly surface: TerminalSurfaceProps;
    readonly onRetry: () => void;
}) {
    switch (phase.kind) {
        case "opening":
        case "connecting":
            return <Notice title="Connecting to the terminal…" />;
        case "reconnecting":
            return (
                <Notice title="Reconnecting…">The connection to the terminal dropped. Clayton is trying again.</Notice>
            );
        case "host-offline":
            return (
                <Notice title="The terminal is not shared right now">
                    Run <code className="font-mono text-zinc-200">clayton share</code> on the computer again. This page
                    connects as soon as it is back.
                </Notice>
            );
        case "live":
            return (
                <div className="relative h-full">
                    <TerminalSurface {...surface} />
                    {phase.exitCode === null ? null : (
                        <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-4 bg-zinc-900/95 px-4 py-3 text-sm">
                            <span>The program exited with code {phase.exitCode}.</span>
                            <Button onClick={onRetry}>Reconnect</Button>
                        </div>
                    )}
                </div>
            );
        case "no-access":
            return (
                <Notice title="This browser has no access to this terminal">
                    Ask the computer's owner for a new sharing link. A link works once, on one device.
                </Notice>
            );
        case "link-invalid":
            return (
                <Notice title="This sharing link no longer works">
                    It was already used, has expired, or was revoked. Ask for a new link.
                </Notice>
            );
        case "access-ended":
            return (
                <Notice title="This device's access has ended">
                    The access expired or the owner revoked it. Ask for a new sharing link.
                </Notice>
            );
        case "failed":
            return <Notice title={phase.message} action={<Button onClick={onRetry}>Try again</Button>} />;
        default:
            return phase satisfies never;
    }
}

/** The connection, and once the program reports its status, what it is doing, such as waiting for permission. */
function StatusBadge({ phase }: { readonly phase: TerminalPhase }) {
    const live = phase.kind === "live" && phase.exitCode === null;
    const program = live && phase.programStatus.state !== "none" ? programStatusLook(phase.programStatus) : null;
    return (
        <span
            role="status"
            title={program === null || !live ? undefined : phase.programStatus.message}
            className="flex items-center gap-1.5 text-xs text-zinc-400"
        >
            <span
                aria-hidden="true"
                className={cn(
                    "size-2 rounded-full",
                    live ? (program?.dot ?? "bg-emerald-400") : "bg-zinc-600",
                    program?.pulse === true ? "animate-pulse" : undefined,
                )}
            />
            {live ? (program?.label ?? "Live") : connectionLabel(phase)}
        </span>
    );
}

/** A strip above the input that says what the program waits for, so a person on a phone sees it without scrolling. */
function ProgramWaiting({ status }: { readonly status: ProgramStatus }) {
    return (
        <section
            aria-label="The program is waiting for you"
            className="flex items-baseline gap-2 border-t border-amber-400/30 bg-amber-400/10 px-3 py-2 text-sm text-amber-100"
        >
            <span className="shrink-0 font-medium">{programStatusLook(status).label}</span>
            {status.message === undefined ? null : <span className="min-w-0 break-words">{status.message}</span>}
        </section>
    );
}

function programStatusLook(status: ProgramStatus): {
    readonly label: string;
    readonly dot: string;
    readonly pulse: boolean;
} {
    switch (status.state) {
        case "none":
        case "idle":
            return { label: "Ready", dot: "bg-emerald-400", pulse: false };
        case "working":
            return {
                label: status.progress === undefined ? "Working" : `Working ${status.progress}%`,
                dot: "bg-sky-400",
                pulse: true,
            };
        case "done":
            return { label: "Done", dot: "bg-emerald-400", pulse: false };
        case "blocked":
            return { label: blockedLabel(status.kind), dot: "bg-amber-400", pulse: true };
        case "error":
            return { label: "Error", dot: "bg-red-400", pulse: false };
        default:
            return status.state satisfies never;
    }
}

function blockedLabel(kind: ProgramStatus["kind"]): string {
    switch (kind) {
        case "permission":
            return "Needs permission";
        case "question":
            return "Has a question";
        case "auth":
            return "Needs sign-in";
        case undefined:
            return "Needs you";
        default:
            return kind satisfies never;
    }
}

function connectionLabel(phase: TerminalPhase): string {
    switch (phase.kind) {
        case "opening":
        case "connecting":
            return "Connecting";
        case "reconnecting":
            return "Reconnecting";
        case "host-offline":
            return "Offline";
        case "live":
            return "Program ended";
        case "no-access":
            return "No access";
        case "link-invalid":
            return "Invalid link";
        case "access-ended":
            return "Access ended";
        case "failed":
            return "Connection failed";
        default:
            return phase satisfies never;
    }
}
