import { type ReactNode, useState, useSyncExternalStore } from "react";

const breakpoint = "(min-width: 64rem)";
const desktop = () => matchMedia(breakpoint).matches;
function subscribe(onChange: () => void) {
    const query = matchMedia(breakpoint);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
}

const minimum = 20;
const maximum = 80;
const clamp = (value: number) => Math.max(minimum, Math.min(maximum, value));

export function SplitPanes({ first, second }: { readonly first: ReactNode; readonly second: ReactNode }) {
    const wide = useSyncExternalStore(subscribe, desktop);
    const [sizes, setSizes] = useState({ wide: 50, narrow: 50 });
    const size = wide ? sizes.wide : sizes.narrow;
    const resize = (value: number) =>
        setSizes((previous) => ({ ...previous, [wide ? "wide" : "narrow"]: clamp(value) }));
    const tracks = `minmax(0, ${size}fr) 8px minmax(0, ${100 - size}fr)`;
    return (
        <div
            className="grid min-h-0 min-w-0 flex-1"
            style={wide ? { gridTemplateColumns: tracks } : { gridTemplateRows: tracks }}
        >
            {first}
            <hr
                aria-label="Resize workspace panes"
                aria-orientation={wide ? "vertical" : "horizontal"}
                aria-controls="workspace-first"
                aria-valuemin={minimum}
                aria-valuemax={maximum}
                aria-valuenow={Math.round(size)}
                tabIndex={0}
                title="Drag to resize. Double-click to reset."
                className="m-0 h-full w-full min-h-0 min-w-0 touch-none select-none rounded-full border-0 bg-transparent [background-image:linear-gradient(var(--text-4),var(--text-4))] [background-position:center] [background-repeat:no-repeat] [background-size:24px_3px] lg:[background-size:3px_24px] outline-none transition-colors duration-150 hover:[background-image:linear-gradient(var(--text-3),var(--text-3))] active:[background-image:linear-gradient(var(--primary),var(--primary))] lg:cursor-col-resize max-lg:cursor-row-resize"
                onPointerDown={(event) => {
                    if (event.button === 0) {
                        event.currentTarget.setPointerCapture(event.pointerId);
                    }
                }}
                onPointerMove={(event) => {
                    const handle = event.currentTarget;
                    const bounds = handle.parentElement?.getBoundingClientRect();
                    if (bounds === undefined || !handle.hasPointerCapture(event.pointerId)) {
                        return;
                    }
                    const available = (wide ? bounds.width : bounds.height) - 8;
                    const position = wide ? event.clientX - bounds.left : event.clientY - bounds.top;
                    resize(((position - 4) / Math.max(available, 1)) * 100);
                }}
                onDoubleClick={() => resize(50)}
                onKeyDown={(event) => {
                    const previous = wide ? "ArrowLeft" : "ArrowUp";
                    const next = wide ? "ArrowRight" : "ArrowDown";
                    switch (event.key) {
                        case previous:
                            resize(size - 5);
                            break;
                        case next:
                            resize(size + 5);
                            break;
                        case "Home":
                            resize(minimum);
                            break;
                        case "End":
                            resize(maximum);
                            break;
                        case "Enter":
                            resize(50);
                            break;
                        default:
                            return;
                    }
                    event.preventDefault();
                }}
            />
            {second}
        </div>
    );
}
