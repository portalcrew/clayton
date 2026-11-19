import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../utils/class-names.ts";

/** A `<details>` summary with a chevron that turns when the disclosure opens, in place of the native triangle. */
export function DisclosureSummary({
    children,
    className,
}: {
    readonly children: ReactNode;
    readonly className?: string;
}) {
    return (
        <summary
            className={cn(
                "flex cursor-pointer list-none items-center gap-1.5 rounded-sm font-medium [&::-webkit-details-marker]:hidden",
                className,
            )}
        >
            <ChevronRight
                aria-hidden="true"
                className="size-3.5 shrink-0 text-text-3 transition-transform duration-200 ease-out [details[open]>summary>&]:rotate-90"
            />
            {children}
        </summary>
    );
}
