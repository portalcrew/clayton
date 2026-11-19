import type { ReactNode } from "react";
import { LoadingWave } from "./loading-wave.tsx";

/** A centered message for states where there is no terminal to show. */
export function Notice({
    title,
    children,
    action,
    pending = false,
}: {
    readonly title: string;
    readonly children?: ReactNode;
    readonly action?: ReactNode;
    readonly pending?: boolean;
}) {
    return (
        <div className="flex h-full items-center justify-center bg-background p-6">
            <div role={pending ? "status" : undefined} className="max-w-md space-y-2 text-center">
                {pending ? (
                    <div className="flex justify-center pb-3">
                        <LoadingWave />
                    </div>
                ) : null}
                <h1 className="text-16 font-semibold text-foreground">{title}</h1>
                {children === undefined ? null : <div className="text-14 text-text-3">{children}</div>}
                {action === undefined ? null : <div className="pt-3">{action}</div>}
            </div>
        </div>
    );
}
