import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { dataTestId } from "../../data-testid.ts";
import type { WindowsUiaAction, WindowsUiaElement, WindowsUiaSnapshot } from "../../services/windows-uia.ts";

const percent = (value: number) => `${value * 100}%`;
const hitTarget =
    "pointer-events-auto block size-full appearance-none border-0 bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white";
type Submit = (action: WindowsUiaAction) => Promise<boolean>;
type EditorState = {
    readonly open: boolean;
    readonly show: () => void;
    readonly close: () => void;
};

function TextControl({
    element,
    submit,
    editor,
}: {
    readonly editor: EditorState;
    readonly element: Extract<WindowsUiaElement, { pattern: "Value" }>;
    readonly submit: (text: string) => Promise<boolean>;
}) {
    const [draft, setDraft] = useState(element.value);
    const [saving, setSaving] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const label = element.name || "Text field";
    return (
        <>
            <button
                type="button"
                aria-label={`Edit ${label}`}
                data-screen-touch-target
                data-focus-surface
                className={hitTarget}
                onClick={() => {
                    flushSync(() => {
                        setDraft(element.value);
                        editor.show();
                    });
                    input.current?.focus();
                    input.current?.select();
                }}
            />
            {editor.open && (
                <form
                    className={`pointer-events-auto absolute top-0 z-10 flex w-max max-w-[80vw] items-center gap-1 rounded-lg bg-white p-1.5 text-slate-950 shadow-lg ring-1 ring-black/10 ${element.left > 0.5 ? "right-0" : "left-0"}`}
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (saving) {
                            return;
                        }
                        setSaving(true);
                        void submit(draft)
                            .then((saved) => {
                                if (saved) {
                                    editor.close();
                                }
                            })
                            .finally(() => setSaving(false));
                    }}
                >
                    <input
                        ref={input}
                        className="min-h-10 min-w-0 rounded-md border border-slate-300 px-2 text-[16px]"
                        aria-label={label}
                        value={draft}
                        maxLength={512}
                        autoComplete="off"
                        enterKeyHint="done"
                        onChange={(event) => setDraft(event.currentTarget.value)}
                    />
                    <button
                        type="submit"
                        disabled={saving}
                        className="min-h-11 rounded-md bg-slate-900 px-3 text-sm text-white"
                    >
                        Apply
                    </button>
                    <button type="button" disabled={saving} className="min-h-11 px-2 text-sm" onClick={editor.close}>
                        Cancel
                    </button>
                </form>
            )}
        </>
    );
}

function Control({
    element,
    windowHandle,
    submit,
    editor,
}: {
    readonly element: WindowsUiaElement;
    readonly windowHandle: string;
    readonly submit: Submit;
    readonly editor: EditorState;
}) {
    const [range, setRange] = useState<number | null>(null);
    const [pending, setPending] = useState(false);
    const target = { windowHandle, runtimeId: element.runtimeId, name: element.name };
    const apply: Submit = async (action) => {
        if (pending) {
            return false;
        }
        setPending(true);
        try {
            return await submit(action);
        } finally {
            setPending(false);
        }
    };
    switch (element.pattern) {
        case "Value":
            return (
                <TextControl
                    element={element}
                    editor={editor}
                    submit={(value) => apply({ ...target, pattern: "Value", value })}
                />
            );
        case "Toggle":
            return (
                <input
                    type="checkbox"
                    aria-label={element.name || "Checkbox"}
                    data-screen-touch-target
                    data-focus-surface
                    checked={element.checked}
                    className={hitTarget}
                    disabled={pending}
                    onChange={(event) =>
                        void apply({ ...target, pattern: "Toggle", value: event.currentTarget.checked })
                    }
                />
            );
        case "RangeValue": {
            const finish = (value: number) => {
                if (range !== null && value !== element.value) {
                    void apply({ ...target, pattern: "RangeValue", value }).finally(() => setRange(null));
                }
            };
            return (
                <input
                    type="range"
                    aria-label={element.name || "Slider"}
                    data-screen-touch-target
                    data-focus-surface
                    min={element.minimum}
                    max={element.maximum}
                    value={range ?? element.value}
                    step="any"
                    disabled={pending}
                    className={`${hitTarget} m-0 touch-pan-y opacity-0 focus-visible:opacity-100`}
                    onChange={(event) => setRange(event.currentTarget.valueAsNumber)}
                    onPointerUp={(event) => finish(event.currentTarget.valueAsNumber)}
                    onPointerCancel={() => setRange(null)}
                    onKeyUp={(event) => finish(event.currentTarget.valueAsNumber)}
                />
            );
        }
        case "Invoke":
        case "SelectionItem":
        case "ExpandCollapse":
            return (
                <button
                    type="button"
                    aria-label={element.name || "Button"}
                    data-screen-touch-target
                    aria-pressed={element.pattern === "SelectionItem" ? element.selected : undefined}
                    aria-expanded={element.pattern === "ExpandCollapse" ? element.expanded : undefined}
                    data-focus-surface
                    disabled={pending}
                    className={hitTarget}
                    onClick={() => void apply({ ...target, pattern: element.pattern })}
                />
            );
        default:
            return element satisfies never;
    }
}

export function WindowsScreenControls({
    snapshot,
    videoRatio,
    submit,
}: {
    readonly snapshot: WindowsUiaSnapshot;
    readonly videoRatio: number;
    readonly submit: Submit;
}) {
    const [editing, setEditing] = useState<string | null>(null);
    const [press, setPress] = useState<{ readonly x: number; readonly y: number } | null>(null);
    useEffect(() => {
        if (press === null) {
            return;
        }
        const fade = setTimeout(() => setPress(null), 270);
        return () => clearTimeout(fade);
    }, [press]);
    const scrollPending = useRef(false);
    const swipeStart = useRef<{ readonly x: number; readonly y: number } | null>(null);
    if (Math.abs(snapshot.width / snapshot.height / videoRatio - 1) > 0.02) {
        return null;
    }
    const pointAt = (surface: HTMLElement, left: number, top: number) => {
        const rect = surface.getBoundingClientRect();
        const x = (left - rect.left) / rect.width;
        const y = (top - rect.top) / rect.height;
        return x >= 0 && x < 1 && y >= 0 && y < 1 ? { windowHandle: snapshot.windowHandle, x, y } : null;
    };
    const scrollAt = (surface: HTMLElement, left: number, top: number, dx: number, dy: number) => {
        if (scrollPending.current || surface.closest('[data-screen-zoomed="true"]') || (dx === 0 && dy === 0)) {
            return;
        }
        const point = pointAt(surface, left, top);
        const horizontal = Math.abs(dx) > Math.abs(dy);
        if (point !== null) {
            scrollPending.current = true;
            void submit({
                ...point,
                pattern: "Scroll",
                axis: horizontal ? "x" : "y",
                forward: (horizontal ? dx : dy) > 0,
            }).finally(() => {
                scrollPending.current = false;
            });
        }
    };
    return (
        <div
            className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 touch-none group-data-[screen-zoomed=true]/screen:touch-auto [-webkit-tap-highlight-color:transparent]"
            onPointerDownCapture={(event) => {
                if (
                    event.pointerType !== "touch" ||
                    !event.isPrimary ||
                    !(event.target instanceof Element) ||
                    !event.target.closest("[data-screen-touch-target]:enabled")
                ) {
                    return;
                }
                const point = pointAt(event.currentTarget, event.clientX, event.clientY);
                if (point !== null) {
                    setPress({ x: point.x, y: point.y });
                }
            }}
            onWheel={(event) => {
                if (!event.ctrlKey && !(event.target instanceof Element && event.target.closest("form"))) {
                    scrollAt(event.currentTarget, event.clientX, event.clientY, event.deltaX, event.deltaY);
                }
            }}
            onTouchStart={(event) => {
                const touch = event.touches.item(0);
                const target = event.target;
                swipeStart.current =
                    event.touches.length === 1 &&
                    touch &&
                    target instanceof Element &&
                    !target.closest("form, [type=range]")
                        ? { x: touch.clientX, y: touch.clientY }
                        : null;
            }}
            onTouchCancel={() => {
                setPress(null);
                swipeStart.current = null;
            }}
            onTouchEnd={(event) => {
                const start = swipeStart.current;
                const touch = event.changedTouches.item(0);
                swipeStart.current = null;
                if (start !== null && touch !== null) {
                    const dx = start.x - touch.clientX;
                    const dy = start.y - touch.clientY;
                    if (Math.max(Math.abs(dx), Math.abs(dy)) >= 24) {
                        scrollAt(event.currentTarget, start.x, start.y, dx, dy);
                    }
                }
            }}
            style={{
                width: `min(100cqw, calc(100cqh * ${videoRatio}))`,
                height: `min(100cqh, calc(100cqw / ${videoRatio}))`,
            }}
        >
            <button
                type="button"
                tabIndex={-1}
                aria-label="Interact with the screen"
                data-focus-surface
                className="pointer-events-auto absolute inset-0 size-full border-0 bg-transparent"
                onClick={(event) => {
                    setEditing(null);
                    const point = pointAt(event.currentTarget, event.clientX, event.clientY);
                    if (point !== null) {
                        void submit({ ...point, pattern: "Tap" });
                    }
                }}
            />
            {press !== null && (
                <span
                    aria-hidden="true"
                    data-testid={dataTestId.screenTouchFeedback}
                    className="pointer-events-none absolute z-40 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-black/35 shadow-[0_0_0_1px_rgba(0,0,0,0.65)]"
                    style={{ left: percent(press.x), top: percent(press.y) }}
                />
            )}
            {snapshot.elements.map((element) => (
                <div
                    key={`${snapshot.windowHandle}:${element.runtimeId}:${element.pattern}`}
                    className={
                        editing === `${snapshot.windowHandle}:${element.runtimeId}`
                            ? "absolute z-30"
                            : element.pattern === "RangeValue"
                              ? "absolute z-10"
                              : "absolute z-20"
                    }
                    style={{
                        left: percent(element.left),
                        top: percent(element.top),
                        width: percent(element.width),
                        height: percent(element.height),
                    }}
                >
                    <Control
                        element={element}
                        windowHandle={snapshot.windowHandle}
                        submit={submit}
                        editor={{
                            open: editing === `${snapshot.windowHandle}:${element.runtimeId}`,
                            show: () => setEditing(`${snapshot.windowHandle}:${element.runtimeId}`),
                            close: () =>
                                setEditing((current) =>
                                    current === `${snapshot.windowHandle}:${element.runtimeId}` ? null : current,
                                ),
                        }}
                    />
                </div>
            ))}
        </div>
    );
}
