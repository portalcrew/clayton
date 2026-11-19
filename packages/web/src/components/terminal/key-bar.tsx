import { TERMINAL_KEYS, type TerminalKeyName } from "@clayton/client";
import { MessageSquareText } from "lucide-react";
import { usePress } from "../utils/use-press.ts";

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
    composer,
}: {
    readonly onKey: (sequence: string) => void;
    /** Where the compose box is always shown, the bar has no button to toggle it. */
    readonly composer?: { readonly open: boolean; readonly toggle: () => void };
}) {
    return (
        <div
            role="toolbar"
            aria-label="Terminal keys"
            className="flex shrink-0 items-center gap-1 px-2 py-1.5 max-sm:px-1 max-sm:py-1"
        >
            {composer === undefined ? null : (
                <button
                    type="button"
                    aria-pressed={composer.open}
                    title="Compose"
                    onClick={composer.toggle}
                    className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-full border-[1px] border-white bg-white px-3 text-13 font-medium text-text-2 shadow-[0_1px_3px_rgba(23,30,36,0.08)] outline-none transition-colors duration-150 hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11 max-sm:min-h-11 max-sm:min-w-11 aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background"
                >
                    <MessageSquareText aria-hidden="true" className="size-4" />
                    <span className="max-sm:sr-only">Compose</span>
                </button>
            )}
            <div className="scroll-fade-x flex min-w-0 gap-1 overflow-x-auto py-0.5 [scrollbar-width:none]">
                {KEYS.map((key) => (
                    <Key key={key.label} label={key.label} onPress={() => onKey(TERMINAL_KEYS[key.key])} />
                ))}
            </div>
        </div>
    );
}

function Key({ label, onPress }: { readonly label: string; readonly onPress: () => void }) {
    // Keeps focus, and with it any open keyboard, where it is, and survives the layout moving under the finger.
    const press = usePress(onPress);
    return (
        <button
            type="button"
            {...press}
            className="min-h-9 min-w-10 shrink-0 rounded-full bg-fill-2 px-3 font-mono text-12 text-text-2 outline-none transition-colors duration-150 hover:bg-fill-3 hover:text-foreground active:bg-fill-4 pointer-coarse:min-h-11 pointer-coarse:min-w-11 max-sm:min-h-11 max-sm:min-w-11"
        >
            {label}
        </button>
    );
}
