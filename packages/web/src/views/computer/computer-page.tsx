import { Plus, X } from "lucide-react";
import { useStore } from "zustand";
import { Button } from "../../components/ui/button.tsx";
import { Dialog } from "../../components/ui/dialog.tsx";
import { Notice } from "../../components/ui/notice.tsx";
import type { TerminalManagementStore } from "../../view-models/computer/terminal-management-store.ts";
import { TerminalPage } from "../terminal/terminal-page.tsx";

export function ComputerPage({ store }: { readonly store: TerminalManagementStore }) {
    const phase = useStore(store, (state) => state.phase);
    const { open, showProfiles, confirmClose, dismissDialog, run } = store.getState();
    if (phase.kind === "connecting") {
        return <Notice title="Connecting to the computer…" />;
    }
    if (phase.kind === "failed") {
        return <Notice title={phase.message} action={<Button onClick={open}>Try again</Button>} />;
    }

    const pending = phase.operation !== null;
    const opening = phase.operation?.action === "create" || phase.operation?.action === "open";
    const selected = phase.list.terminals.find(({ id }) => id === phase.selected?.id);
    const closing = phase.dialog?.kind === "close" ? phase.dialog.id : null;
    const closeTarget = phase.list.terminals.find(({ id }) => id === closing);
    return (
        <div className="flex h-dvh flex-col bg-[#0b0d10] text-zinc-200">
            <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-white/10 px-3 py-2">
                <h1 className="font-semibold">Terminals</h1>
                <nav
                    className="order-last flex w-full gap-1 overflow-x-auto sm:order-none sm:w-auto sm:flex-1"
                    aria-label="Terminals"
                >
                    {phase.list.terminals.map(({ id, label }) => (
                        <div key={id} className="flex shrink-0 items-center rounded-lg border border-white/10">
                            <button
                                type="button"
                                className="min-h-11 rounded-l-lg px-3 text-sm hover:bg-white/10 aria-pressed:bg-emerald-400/15 aria-pressed:text-emerald-200"
                                aria-pressed={selected?.id === id}
                                disabled={pending}
                                onClick={() => run({ action: "open", terminalId: id })}
                            >
                                {label}
                            </button>
                            <button
                                type="button"
                                className="inline-grid min-h-11 min-w-11 place-items-center rounded-r-lg text-zinc-400 hover:bg-white/10 hover:text-zinc-50"
                                aria-label={`Close ${label}`}
                                disabled={pending}
                                onClick={() => confirmClose(id)}
                            >
                                <X aria-hidden="true" className="size-4" />
                            </button>
                        </div>
                    ))}
                </nav>
                <Button variant="secondary" className="ml-auto" onClick={showProfiles} disabled={pending}>
                    <Plus aria-hidden="true" className="size-4" />
                    New terminal
                </Button>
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
                            phase.list.terminals.length === 0 ? "No terminals yet." : "Select a terminal to open it."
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
            {phase.dialog?.kind === "new" ? (
                <Dialog
                    title="New terminal"
                    description="Choose a shell installed on this computer."
                    onClose={dismissDialog}
                >
                    {phase.list.profiles.length === 0 ? (
                        <p>No supported shells were detected.</p>
                    ) : (
                        <div className="grid gap-2">
                            {phase.list.profiles.map(({ id, label }) => (
                                <Button
                                    key={id}
                                    variant="secondary"
                                    onClick={() => run({ action: "create", profileId: id })}
                                >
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
