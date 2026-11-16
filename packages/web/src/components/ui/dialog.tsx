import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { ReactNode } from "react";

/** A modal dialog with an accessible title and description, closed by Escape, the close button or the backdrop. */
export function Dialog({
    title,
    description,
    onClose,
    children,
}: {
    readonly title: string;
    readonly description: string;
    readonly onClose: () => void;
    readonly children: ReactNode;
}) {
    return (
        <DialogPrimitive.Root
            open
            onOpenChange={(open) => {
                if (!open) {
                    onClose();
                }
            }}
        >
            <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/60" />
                <DialogPrimitive.Content className="fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] overflow-y-auto rounded-t-2xl border border-white/10 bg-zinc-900 p-5 text-zinc-200 shadow-xl sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-full sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl">
                    <div className="mb-4 flex items-start justify-between gap-4">
                        <div className="space-y-1">
                            <DialogPrimitive.Title className="text-base font-semibold text-zinc-50">
                                {title}
                            </DialogPrimitive.Title>
                            <DialogPrimitive.Description className="text-sm text-zinc-400">
                                {description}
                            </DialogPrimitive.Description>
                        </div>
                        <DialogPrimitive.Close
                            aria-label="Close"
                            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-zinc-400 outline-none hover:bg-white/10 hover:text-zinc-100 focus-visible:ring-2 focus-visible:ring-emerald-400"
                        >
                            <X aria-hidden="true" className="size-4" />
                        </DialogPrimitive.Close>
                    </div>
                    {children}
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    );
}
