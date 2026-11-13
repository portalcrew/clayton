import { cn } from "../../lib-class-names.ts";

/** Keys a phone keyboard lacks but terminal programs such as Claude Code rely on. */
const KEYS = [
    { label: "Esc", sequence: "\u001b" },
    { label: "Tab", sequence: "\t" },
    { label: "⇧Tab", sequence: "\u001b[Z" },
    { label: "Ctrl-C", sequence: "\u0003" },
    { label: "↑", sequence: "\u001b[A" },
    { label: "↓", sequence: "\u001b[B" },
    { label: "←", sequence: "\u001b[D" },
    { label: "→", sequence: "\u001b[C" },
    { label: "Enter", sequence: "\r" },
] as const;

export function KeyBar({
    onKey,
    className,
}: {
    readonly onKey: (sequence: string) => void;
    readonly className?: string;
}) {
    return (
        <div
            role="toolbar"
            aria-label="Terminal keys"
            className={cn("flex gap-1 overflow-x-auto px-2 py-1.5", className)}
        >
            {KEYS.map((key) => (
                <button
                    key={key.label}
                    type="button"
                    // Keep focus, and with it the phone keyboard, on the terminal.
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => onKey(key.sequence)}
                    className="shrink-0 rounded-md border border-white/10 bg-white/5 px-3 py-1.5 font-mono text-xs text-zinc-200 active:bg-white/15"
                >
                    {key.label}
                </button>
            ))}
        </div>
    );
}
