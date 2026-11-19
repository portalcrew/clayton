import type { MouseEvent, ReactNode } from "react";
import { cn } from "../utils/class-names.ts";

const VARIANTS = {
    primary: "bg-emerald-400/90 text-zinc-950 hover:bg-emerald-300",
    secondary: "border border-white/15 bg-white/5 text-zinc-100 hover:bg-white/10",
    danger: "bg-red-500/90 text-white hover:bg-red-400",
} as const;

export function Button({
    children,
    onClick,
    variant = "primary",
    disabled = false,
    className,
}: {
    readonly children: ReactNode;
    readonly onClick: (event: MouseEvent<HTMLButtonElement>) => void;
    readonly variant?: keyof typeof VARIANTS;
    readonly disabled?: boolean;
    readonly className?: string;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            className={cn(
                "inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium disabled:opacity-60",
                VARIANTS[variant],
                className,
            )}
        >
            {children}
        </button>
    );
}
