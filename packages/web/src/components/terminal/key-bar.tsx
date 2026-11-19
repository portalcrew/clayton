import { TERMINAL_KEYS, type TerminalKeyName } from "@clayton/client";
import { MessageSquareText } from "lucide-react";

/** Keys a phone keyboard lacks but terminal programs such as Claude Code rely on. */
const KEYS: readonly { readonly label: string; readonly key: TerminalKeyName }[] = [
    { label: "Esc", key: "escape" },
    { label: "Tab", key: "tab" },
    { label: "⇧Tab", key: "shift-tab" },
    { label: "Ctrl-C", key: "ctrl-c" },
    { label: "↑", key: "up" },
    { label: "↓", key: "down" },
    { label: "←", key: "left" },
    { label: "→", key: "right" },
    { label: "Enter", key: "enter" },
];

export function KeyBar({
    onKey,
    composerOpen,
    onToggleComposer,
}: {
    readonly onKey: (sequence: string) => void;
    readonly composerOpen: boolean;
    readonly onToggleComposer: () => void;
}) {
    return (
        <div role="toolbar" aria-label="Terminal keys" className="flex shrink-0 items-start border-t border-white/10">
            <button
                type="button"
                aria-pressed={composerOpen}
                title="Compose"
                onClick={onToggleComposer}
                className="my-1.5 ml-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-3 text-sm text-zinc-200 outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400 aria-pressed:border-emerald-400/50 aria-pressed:bg-emerald-400/10"
            >
                <MessageSquareText aria-hidden="true" className="size-4" />
                <span className="max-sm:sr-only">Compose</span>
            </button>
            <div className="flex min-w-0 gap-1 overflow-x-auto px-2 py-1.5">
                {KEYS.map((key) => (
                    <button
                        key={key.label}
                        type="button"
                        // Keep focus, and with it the phone keyboard, on the terminal.
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => onKey(TERMINAL_KEYS[key.key])}
                        className="min-h-11 min-w-11 shrink-0 rounded-md border border-white/10 bg-white/5 px-3 py-1.5 font-mono text-xs text-zinc-200 outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 active:bg-white/15"
                    >
                        {key.label}
                    </button>
                ))}
            </div>
        </div>
    );
}
