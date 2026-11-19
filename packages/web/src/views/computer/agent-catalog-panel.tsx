import { ChevronRight } from "lucide-react";
import { useStore } from "zustand";
import { Button } from "../../components/ui/button.tsx";
import type { AgentCatalogStore } from "../../view-models/computer/agent-catalog-store.ts";
import type { HistoryAgentId } from "../../view-models/computer/history-agents.ts";

export function AgentCatalogPanel({
    store,
    onSelect,
}: {
    readonly store: AgentCatalogStore;
    readonly onSelect: (agent: HistoryAgentId) => void;
}) {
    const phase = useStore(store, (state) => state.phase);
    const { open, refresh } = store.getState();
    return (
        <section aria-label="Agent histories" className="h-full overflow-y-auto bg-background px-2 py-3">
            <div className="mb-2 flex min-h-9 flex-wrap items-center justify-between gap-2 px-2">
                <h2 className="text-14 font-semibold text-foreground">Agent histories</h2>
                {phase.kind === "ready" && (
                    <Button variant="ghost" onClick={refresh}>
                        Scan again
                    </Button>
                )}
                {phase.kind === "idle" && (
                    <Button variant="ghost" onClick={open}>
                        Continue scan
                    </Button>
                )}
            </div>
            {phase.kind === "unsupported" ? (
                <p className="px-2 text-13 text-text-3">This connection does not support saved agent histories.</p>
            ) : (
                <>
                    {phase.kind === "scanning" && (
                        <p role="status" className="mb-2 px-2 text-13 text-text-3 motion-safe:animate-delayed-reveal">
                            Scanning for saved conversations&hellip;
                        </p>
                    )}
                    {phase.kind === "ready" && phase.incomplete && (
                        <p role="status" className="mb-2 px-2 text-13 text-warning-ink">
                            Some histories could not be checked. Scan again to retry.
                        </p>
                    )}
                    {phase.kind === "ready" && phase.found.length === 0 && !phase.incomplete && (
                        <p className="px-2 text-13 text-text-3">No saved agent conversations found.</p>
                    )}
                    {phase.found.length > 0 && (
                        <ul className="space-y-0.5">
                            {phase.found.map(({ id, label }) => (
                                <li key={id}>
                                    <button
                                        type="button"
                                        className="group flex min-h-10 w-full items-center justify-between gap-2 px-3 py-2 text-left text-14 font-medium text-text-2 hover:text-foreground pointer-coarse:min-h-11 rounded-[16px] outline-none transition-colors duration-150 hover:bg-fill-2"
                                        onClick={() => onSelect(id)}
                                    >
                                        {label}
                                        <ChevronRight
                                            aria-hidden="true"
                                            className="size-4 shrink-0 text-text-4 group-hover:text-text-3"
                                        />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
        </section>
    );
}
