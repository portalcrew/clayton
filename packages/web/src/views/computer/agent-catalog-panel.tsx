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
        <section aria-label="Agent histories" className="h-full overflow-y-auto bg-[#101317] p-3">
            <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">Agent histories</h2>
                {phase.kind === "ready" && (
                    <Button variant="secondary" onClick={refresh}>
                        Scan again
                    </Button>
                )}
                {phase.kind === "idle" && (
                    <Button variant="secondary" onClick={open}>
                        Continue scan
                    </Button>
                )}
            </div>
            {phase.kind === "unsupported" ? (
                <p className="text-sm text-zinc-400">This connection does not support saved agent histories.</p>
            ) : (
                <>
                    {phase.kind === "scanning" && (
                        <p role="status" className="mb-3 text-sm text-zinc-400">
                            Scanning for saved conversations&hellip;
                        </p>
                    )}
                    {phase.kind === "ready" && phase.incomplete && (
                        <p role="status" className="mb-3 text-sm text-amber-200">
                            Some histories could not be checked. Scan again to retry.
                        </p>
                    )}
                    {phase.kind === "ready" && phase.found.length === 0 && !phase.incomplete && (
                        <p className="text-sm text-zinc-400">No saved agent conversations found.</p>
                    )}
                    {phase.found.length > 0 && (
                        <ul className="divide-y divide-white/10 overflow-hidden rounded-md border border-white/10">
                            {phase.found.map(({ id, label }) => (
                                <li key={id}>
                                    <button
                                        type="button"
                                        className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm text-zinc-100 hover:bg-white/5 focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-emerald-400"
                                        onClick={() => onSelect(id)}
                                    >
                                        {label}
                                        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-zinc-400" />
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
