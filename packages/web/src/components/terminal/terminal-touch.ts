import { clampTerminalViewportY, syncTerminalScrollIntentFromViewport } from "virtual:clayton-orca-terminal";
import type { Terminal } from "@xterm/xterm";

const dragThreshold = 8;
const releaseWindow = 100;
const frameDuration = 16;
// Use Orca's row accumulation and release curve, with DOM touch events as the input source.
const glideDecay = 0.972;

interface Contact {
    readonly id: number;
    readonly x: number;
    readonly y: number;
    readonly time: number;
}

type Gesture =
    | { readonly kind: "idle" }
    | { readonly kind: "press"; readonly origin: Contact; readonly suppressTap: boolean }
    | { readonly kind: "ignore"; readonly origin: Contact }
    | { readonly kind: "drag"; readonly contact: Contact; readonly velocity: number };

function locate(touches: TouchList, id: number): Touch | undefined {
    return Array.from(touches).find((touch) => touch.identifier === id);
}

function contact(touch: Touch, time: number): Contact {
    return { id: touch.identifier, x: touch.clientX, y: touch.clientY, time };
}

export function attachTerminalTouch(terminal: Terminal, screen: HTMLElement) {
    let gesture: Gesture = { kind: "idle" };
    let remainder = 0;
    let frame: number | undefined;
    const usesTuiScrolling = () =>
        terminal.buffer.active.type === "alternate" ||
        ["vt200", "drag", "any"].includes(terminal.modes.mouseTrackingMode);

    function movePixels(pixels: number, at: Contact): boolean {
        const rowHeight = screen.getBoundingClientRect().height / terminal.rows;
        if (rowHeight <= 0) {
            return false;
        }
        remainder += pixels / rowHeight;
        const rows = Math.trunc(remainder);
        remainder -= rows;
        if (usesTuiScrolling()) {
            // Hand off to xterm's wheel handler so it can honor the TUI's mouse and cursor-key modes.
            for (let i = 0; i < Math.min(Math.abs(rows), 16); i++) {
                screen.dispatchEvent(
                    new WheelEvent("wheel", {
                        bubbles: true,
                        cancelable: true,
                        clientX: at.x,
                        clientY: at.y,
                        deltaMode: WheelEvent.DOM_DELTA_LINE,
                        deltaY: Math.sign(rows),
                    }),
                );
            }
            return false;
        }
        const buffer = terminal.buffer.active;
        const target = clampTerminalViewportY(buffer.viewportY + rows, buffer.baseY);
        if (target !== buffer.viewportY) {
            terminal.scrollToLine(target);
            syncTerminalScrollIntentFromViewport(terminal);
        }
        return pixels < 0 ? target > 0 : target < buffer.baseY;
    }

    function stop() {
        if (frame !== undefined) {
            cancelAnimationFrame(frame);
            frame = undefined;
        }
        remainder = 0;
        gesture = { kind: "idle" };
    }

    function glide(initialVelocity: number, at: Contact) {
        let last = performance.now();
        let velocity = initialVelocity;
        const advance = (time: number) => {
            frame = undefined;
            if (usesTuiScrolling()) {
                return;
            }
            const elapsed = Math.min(Math.max(time - last, 0), 32);
            last = time;
            velocity *= glideDecay ** (elapsed / frameDuration);
            if (Math.abs(velocity) >= 0.04 && (elapsed === 0 || movePixels(velocity * elapsed, at))) {
                frame = requestAnimationFrame(advance);
            }
        };
        frame = requestAnimationFrame(advance);
    }

    function start(event: TouchEvent) {
        const touch = event.touches.item(0);
        if (touch === null) {
            return;
        }
        const interrupted = frame !== undefined;
        stop();
        const origin = contact(touch, event.timeStamp);
        gesture =
            event.touches.length === 1
                ? { kind: "press", origin, suppressTap: interrupted }
                : { kind: "ignore", origin };
    }

    function move(event: TouchEvent) {
        if (gesture.kind === "idle" || gesture.kind === "ignore" || event.touches.length !== 1) {
            return;
        }
        const previous = gesture.kind === "press" ? gesture.origin : gesture.contact;
        const touch = locate(event.touches, previous.id);
        if (touch === undefined) {
            return;
        }
        const current = contact(touch, event.timeStamp);
        const dy = previous.y - current.y;
        if (gesture.kind === "press") {
            const dx = Math.abs(previous.x - current.x);
            if (dx >= dragThreshold && dx > Math.abs(dy)) {
                gesture = { kind: "ignore", origin: previous };
                return;
            }
            if (Math.abs(dy) < dragThreshold) {
                return;
            }
        }
        event.preventDefault();
        const elapsed = current.time - previous.time;
        const velocity = elapsed > 0 ? Math.max(-2, Math.min(2, dy / elapsed)) : 0;
        const priorVelocity = gesture.kind === "drag" && elapsed <= releaseWindow ? gesture.velocity : 0;
        gesture = { kind: "drag", contact: current, velocity: priorVelocity * 0.55 + velocity * 0.45 };
        movePixels(dy, current);
    }

    function end(event: TouchEvent) {
        const state = gesture;
        if (state.kind === "idle") {
            return;
        }
        const previous = state.kind === "drag" ? state.contact : state.origin;
        const released = locate(event.changedTouches, previous.id);
        if (released === undefined) {
            return;
        }
        gesture = { kind: "idle" };
        if (state.kind !== "press" || state.suppressTap) {
            event.preventDefault();
        }
        if (
            state.kind === "drag" &&
            !usesTuiScrolling() &&
            event.timeStamp - previous.time < releaseWindow &&
            Math.abs(state.velocity) >= 0.04
        ) {
            glide(state.velocity, previous);
        }
    }

    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    screen.addEventListener("touchstart", start, { ...options, passive: true });
    screen.addEventListener("touchmove", move, { ...options, passive: false });
    screen.addEventListener("touchend", end, { ...options, passive: false });
    screen.addEventListener("touchcancel", stop, options);
    return {
        stop,
        dispose: () => {
            listeners.abort();
            stop();
        },
    };
}
