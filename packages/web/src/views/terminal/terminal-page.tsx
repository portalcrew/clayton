import { useStore } from "zustand";
import { KeyBar } from "../../components/terminal/key-bar.tsx";
import { TerminalSurface } from "../../components/terminal/terminal-surface.tsx";
import { Button, Notice } from "../../components/ui/notice.tsx";
import type { TerminalPhase, TerminalStore } from "../../view-models/terminal/terminal-store.ts";

export function TerminalPage({ store }: { readonly store: TerminalStore }) {
    const phase = useStore(store, (state) => state.phase);
    const actions = useStore(store, (state) => state);
    return (
        <div className="flex h-dvh flex-col bg-[#0b0d10] text-zinc-200">
            <header className="flex items-center justify-between gap-3 border-b border-white/10 px-3 py-2 text-sm">
                <span className="truncate font-medium">
                    {phase.kind === "live" && phase.title !== "" ? phase.title : "Clayton"}
                </span>
                <StatusBadge phase={phase} />
            </header>
            <main className="min-h-0 flex-1">
                <PhaseContent phase={phase} store={store} onRetry={actions.retry} />
            </main>
            {phase.kind === "live" && phase.exitCode === null ? (
                <KeyBar onKey={actions.input} className="border-t border-white/10" />
            ) : null}
        </div>
    );
}

function PhaseContent({
    phase,
    store,
    onRetry,
}: {
    readonly phase: TerminalPhase;
    readonly store: TerminalStore;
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
                    <TerminalSurface
                        bindSink={store.getState().bindSink}
                        onInput={store.getState().input}
                        onViewportSize={store.getState().viewportSize}
                    />
                    {phase.exitCode === null ? null : (
                        <div className="absolute inset-x-0 bottom-0 bg-zinc-900/95 px-4 py-3 text-center text-sm">
                            The program exited with code {phase.exitCode}.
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
