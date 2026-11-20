import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "../ui/button.tsx";

declare global {
    interface Window {
        readonly CloseWatcher?: new (options: { readonly signal: AbortSignal }) => EventTarget;
    }
}

function touchGeometry(touches: TouchList, viewport: HTMLElement) {
    const a = touches.item(0);
    const b = touches.item(1);
    if (a === null || b === null || touches.length !== 2) {
        return null;
    }
    const rect = viewport.getBoundingClientRect();
    return {
        x: (a.clientX + b.clientX) / 2 - rect.left,
        y: (a.clientY + b.clientY) / 2 - rect.top,
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
    };
}

function installPinch(viewport: HTMLElement, stage: HTMLElement) {
    const controller = new AbortController();
    let scale = 1;
    let origin: { x: number; y: number; distance: number; scale: number } | null = null;
    const begin = (event: TouchEvent) => {
        const geometry = touchGeometry(event.touches, viewport);
        origin = geometry && {
            x: viewport.scrollLeft + geometry.x,
            y: viewport.scrollTop + geometry.y,
            distance: Math.max(1, geometry.distance),
            scale,
        };
        if (origin !== null && event.cancelable) {
            event.preventDefault();
        }
    };
    viewport.addEventListener("touchstart", begin, { passive: false, signal: controller.signal });
    viewport.addEventListener(
        "touchmove",
        (event) => {
            const geometry = touchGeometry(event.touches, viewport);
            if (geometry === null || origin === null) {
                return;
            }
            if (event.cancelable) {
                event.preventDefault();
            }
            scale = Math.max(1, Math.min(6, (origin.scale * geometry.distance) / origin.distance));
            stage.dataset["screenZoomed"] = String(scale > 1);
            stage.style.width = `${scale * 100}%`;
            stage.style.height = `${scale * 100}%`;
            const factor = scale / origin.scale;
            viewport.scrollLeft = origin.x * factor - geometry.x;
            viewport.scrollTop = origin.y * factor - geometry.y;
        },
        { passive: false, signal: controller.signal },
    );
    const end = () => {
        origin = null;
    };
    viewport.addEventListener("touchend", end, { signal: controller.signal });
    viewport.addEventListener("touchcancel", end, { signal: controller.signal });
    return () => {
        controller.abort();
        delete stage.dataset["screenZoomed"];
        stage.style.removeProperty("width");
        stage.style.removeProperty("height");
        viewport.scrollTo(0, 0);
    };
}

export function ScreenPreviewSurface({
    label,
    full,
    status,
    onStart,
    onDone,
    children,
}: {
    readonly label: string;
    readonly full: boolean;
    readonly status: string | null;
    readonly onStart: (() => void) | null;
    readonly onDone: () => void;
    readonly children: ReactNode;
}) {
    const shell = useRef<HTMLDivElement>(null);
    const element = useRef<HTMLDialogElement>(null);
    const viewport = useRef<HTMLDivElement>(null);
    const stage = useRef<HTMLDivElement>(null);
    const opening = useRef<AbortController | null>(null);
    const [nativeRequested, setNativeRequested] = useState(false);
    const fallbackModal = full && !nativeRequested;

    useEffect(() => {
        const dialog = element.current;
        if (dialog === null) {
            return;
        }
        // A native modal is itself in the top layer. Keep the dialog inside the fullscreen surface's normal layout.
        if (fallbackModal) {
            dialog.showModal();
        } else {
            dialog.show();
        }
        return () => dialog.close();
    }, [fallbackModal]);

    useEffect(() => {
        if (!full) {
            return;
        }
        const root = shell.current;
        const exit = () => {
            if (document.fullscreenElement === null) {
                onDone();
            }
        };
        const native = opening.current;
        document.addEventListener("fullscreenchange", exit);
        const stopPinch = viewport.current && stage.current ? installPinch(viewport.current, stage.current) : null;
        return () => {
            native?.abort();
            if (opening.current === native) {
                opening.current = null;
            }
            stopPinch?.();
            document.removeEventListener("fullscreenchange", exit);
            if (root && document.fullscreenElement === root) {
                void document.exitFullscreen().catch(() => undefined);
            }
        };
    }, [full, onDone]);

    const start = () => {
        const root = shell.current;
        if (onStart === null) {
            return;
        }
        if (root && document.fullscreenEnabled && matchMedia("(pointer: coarse)").matches) {
            const request = new AbortController();
            opening.current = request;
            setNativeRequested(true);
            const CloseRequest = window.CloseWatcher;
            if (CloseRequest !== undefined) {
                new CloseRequest({ signal: request.signal }).addEventListener("close", onDone, { once: true });
            }
            void root
                .requestFullscreen({ navigationUI: "hide" })
                .then(async () => {
                    if (request.signal.aborted) {
                        if (document.fullscreenElement === root) {
                            await document.exitFullscreen();
                        }
                        return;
                    }
                    await screen.orientation?.lock?.("landscape").catch(() => undefined);
                })
                .catch(() => {
                    if (!request.signal.aborted) {
                        request.abort();
                        setNativeRequested(false);
                    }
                });
        } else {
            setNativeRequested(false);
        }
        onStart();
    };

    return (
        <div ref={shell} className="relative size-full bg-black">
            <dialog
                ref={element}
                aria-label={full ? `${label} preview` : undefined}
                onCancel={(event) => {
                    event.preventDefault();
                    if (full) {
                        onDone();
                    }
                }}
                className={
                    fallbackModal
                        ? "fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-black text-white"
                        : "relative m-0 size-full max-h-none max-w-none overflow-hidden bg-black text-white"
                }
            >
                <div
                    ref={viewport}
                    className={
                        full
                            ? "size-full touch-pan-x touch-pan-y overflow-auto overscroll-none [scrollbar-width:none]"
                            : "size-full overflow-hidden"
                    }
                >
                    <div ref={stage} className="group/screen relative size-full [container-type:size]">
                        {children}
                    </div>
                </div>
                {full && status !== null && (
                    <p
                        role="status"
                        className="pointer-events-none absolute inset-x-0 bottom-0 mx-auto mb-2 w-fit max-w-[90%] rounded-md bg-black/85 px-3 py-2 text-sm text-white"
                    >
                        {status}
                    </p>
                )}
                {onStart !== null && (
                    <div hidden={full} className="absolute right-2 bottom-2">
                        <Button onClick={start} className="min-h-11 shadow-floating">
                            Start interaction
                        </Button>
                    </div>
                )}
            </dialog>
        </div>
    );
}
