import { CircleAlert, CircleCheck, Info, type LucideIcon, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../utils/class-names.ts";

const TONES = {
    error: {
        icon: CircleAlert,
        surface: "border-destructive/20 bg-[oklch(0.97_0.02_27/0.6)] text-destructive",
    },
    warning: {
        icon: TriangleAlert,
        surface: "border-[oklch(0.62_0.14_75/0.16)] bg-[oklch(0.98_0.03_85/0.7)] text-warning-ink",
    },
    info: {
        icon: Info,
        surface: "border-primary/25 bg-primary-subtle text-primary",
    },
    success: {
        icon: CircleCheck,
        surface: "border-success/25 bg-success/10 text-[oklch(0.5_0.12_155)]",
    },
} as const satisfies Record<string, { readonly icon: LucideIcon; readonly surface: string }>;

export const alertSurfaceClassName = (tone: keyof typeof TONES) =>
    cn("rounded-md border text-13 backdrop-blur-[80px] [overflow-wrap:anywhere]", TONES[tone].surface);

/** A tinted, frosted message box. Its role stays with the caller, which knows whether the message interrupts. */
export function Alert({
    tone,
    role,
    className,
    children,
}: {
    readonly tone: keyof typeof TONES;
    readonly role?: "alert" | "status";
    readonly className?: string;
    readonly children: ReactNode;
}) {
    const Icon = TONES[tone].icon;
    return (
        <div className={cn("flex gap-2 px-4 py-3", alertSurfaceClassName(tone), className)}>
            <Icon aria-hidden="true" className="mt-[3px] size-3.5 shrink-0" />
            <div role={role} className="min-w-0 flex-1">
                {children}
            </div>
        </div>
    );
}
