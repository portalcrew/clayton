import type { ReactNode } from "react";

/** A centered message for states where there is no terminal to show. */
export function Notice({
    title,
    children,
    action,
}: {
    readonly title: string;
    readonly children?: ReactNode;
    readonly action?: ReactNode;
}) {
    return (
        <div className="flex h-full items-center justify-center p-6">
            <div className="max-w-md space-y-3 text-center">
                <h1 className="text-lg font-semibold text-zinc-100">{title}</h1>
                {children === undefined ? null : <div className="text-sm leading-6 text-zinc-400">{children}</div>}
                {action === undefined ? null : <div className="pt-2">{action}</div>}
            </div>
        </div>
    );
}
