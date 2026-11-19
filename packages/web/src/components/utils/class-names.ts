import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Without the theme's numeric text sizes, tailwind-merge reads `text-13` as a color and drops it next to one.
const twMerge = extendTailwindMerge({
    extend: { theme: { text: ["11", "12", "13", "14", "15", "16", "24", "chat-code"] } },
});

export function cn(...values: ClassValue[]): string {
    return twMerge(clsx(values));
}
