import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { ReactNode } from "react";
import { iconButtonClassName } from "./button.tsx";

const overlaySurfaceClassName = "border-[1px] border-white bg-background shadow-floating";

/**
 * A modal dialog with an accessible title and description, closed by Escape, the close button or the backdrop.
 * Phones get a sheet rising from the bottom edge; wider screens get a centered panel.
 */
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
                <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/30 motion-safe:animate-fade-in" />
                <DialogPrimitive.Content
                    className={`${overlaySurfaceClassName} fixed inset-x-0 bottom-0 z-50 max-h-[90dvh] overflow-y-auto rounded-t-overlay border-b-0 px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-14 text-foreground max-sm:motion-safe:animate-sheet-enter sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-full sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-overlay sm:border-b-[1px] sm:px-6 sm:pt-5 sm:pb-6 sm:motion-safe:animate-fade-in`}
                >
                    <div className="mb-5 flex items-start justify-between gap-4">
                        <div className="min-w-0 space-y-1 pt-1.5">
                            <DialogPrimitive.Title className="text-16 font-semibold text-foreground">
                                {title}
                            </DialogPrimitive.Title>
                            <DialogPrimitive.Description className="text-13 text-text-3">
                                {description}
                            </DialogPrimitive.Description>
                        </div>
                        <DialogPrimitive.Close aria-label="Close" className={`${iconButtonClassName} -mr-2`}>
                            <X aria-hidden="true" />
                        </DialogPrimitive.Close>
                    </div>
                    {children}
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    );
}
