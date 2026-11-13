import type { ReactNode } from "react";

export function Button({ children, onClick }: { readonly children: ReactNode; readonly onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="rounded-lg bg-emerald-400/90 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-300"
        >
            {children}
        </button>
    );
}
