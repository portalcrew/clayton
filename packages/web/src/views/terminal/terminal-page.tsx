import { MonitorSmartphone, Share2 } from "lucide-react";
import type { ReactNode } from "react";
import { useStore } from "zustand";
import { KeyBar } from "../../components/terminal/key-bar.tsx";
import { TerminalSurface, type TerminalSurfaceProps } from "../../components/terminal/terminal-surface.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Notice } from "../../components/ui/notice.tsx";
import { formatMoment } from "../../components/utils/time.ts";
import type {
    DeviceAccessView,
    TerminalPanel,
    TerminalPhase,
    TerminalStore,
} from "../../view-models/terminal/terminal-store.ts";
import { DevicesDialog } from "./devices-dialog.tsx";
import { SharingDialog } from "./sharing-dialog.tsx";

export function TerminalPage({ store }: { readonly store: TerminalStore }) {
    const phase = useStore(store, (state) => state.phase);
    const access = useStore(store, (state) => state.access);
    const panel = useStore(store, (state) => state.panel);
    // Actions are stable for the store's lifetime; only state drives rendering.
    const { input, retry, bindSink, viewportSize, openSharing, openDevices, closePanel } = store.getState();
    return (
        <div className="flex h-dvh flex-col bg-[#0b0d10] text-zinc-200">
            <header className="flex items-center justify-between gap-3 border-b border-white/10 px-3 py-2 text-sm">
                <span className="min-w-0 truncate font-medium">
                    {phase.kind === "live" && phase.title !== "" ? phase.title : "Clayton"}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                    <StatusBadge phase={phase} />
                    {access.kind === "held" ? (
                        <>
                            <HeaderButton label="Share" onClick={openSharing}>
                                <Share2 aria-hidden="true" className="size-4" />
                            </HeaderButton>
                            <HeaderButton label="Devices" onClick={openDevices}>
                                <MonitorSmartphone aria-hidden="true" className="size-4" />
                            </HeaderButton>
                        </>
                    ) : null}
                </div>
            </header>
            <AccessReminder access={access} />
            <main className="min-h-0 flex-1">
                <PhaseContent
                    phase={phase}
                    onRetry={retry}
                    surface={{ bindSink, onInput: input, onViewportSize: viewportSize }}
                />
            </main>
            {phase.kind === "live" && phase.exitCode === null ? (
                <KeyBar onKey={input} className="border-t border-white/10" />
            ) : null}
            <PanelDialog panel={panel} onClose={closePanel} />
        </div>
    );
}

function HeaderButton({
    label,
    onClick,
    children,
}: {
    readonly label: string;
    readonly onClick: () => void;
    readonly children: ReactNode;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="ml-1 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-zinc-300 hover:bg-white/10 hover:text-zinc-50"
        >
            {children}
            <span className="max-sm:sr-only">{label}</span>
        </button>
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

function StatusBadge({ phase }: { readonly phase: TerminalPhase }) {
    const live = phase.kind === "live" && phase.exitCode === null;
    return (
        <span className="flex items-center gap-1.5 text-xs text-zinc-400">
            <span
                aria-hidden="true"
                className={live ? "size-2 rounded-full bg-emerald-400" : "size-2 rounded-full bg-zinc-600"}
            />
            {live ? "Live" : "Not connected"}
        </span>
    );
}
