import type { MouseEvent, ReactNode } from "react";
import { cn } from "../utils/class-names.ts";

const VARIANTS = {
    primary: "border-transparent bg-foreground text-background hover:bg-foreground/85 active:bg-foreground/75",
    secondary: "border-border bg-transparent text-foreground hover:bg-accent active:bg-fill-4",
    ghost: "border-transparent bg-transparent text-text-2 hover:bg-accent hover:text-foreground active:bg-fill-4",
    danger: "border-transparent bg-destructive text-white hover:bg-destructive/90 active:bg-destructive/80",
} as const;

export const iconButtonClassName =
    "inline-flex size-9 shrink-0 items-center justify-center rounded-full text-text-2 outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground active:bg-fill-4 pointer-coarse:size-11 disabled:opacity-50 [&_svg]:size-4";

export const buttonClassName = (variant: keyof typeof VARIANTS) =>
    cn(
        "inline-flex min-h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-4 text-13 font-medium outline-none transition-colors duration-150 pointer-coarse:min-h-11 disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
        VARIANTS[variant],
    );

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
        <button type="button" onClick={onClick} disabled={disabled} className={cn(buttonClassName(variant), className)}>
            {children}
        </button>
    );
}
