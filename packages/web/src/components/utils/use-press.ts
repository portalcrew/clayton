import { type PointerEvent, useRef } from "react";

const clickAfterPress = 600;

/**
 * Handlers for a button that must not take focus from a text field and must not lose a touch to layout.
 *
 * On a phone, lifting a finger off such a button can close the keyboard first. The page then grows, the button moves
 * away from the finger, and the browser drops the click. A touch or pen press therefore acts on the release of the
 * pointer it captured, wherever the button has moved; the click that may follow is ignored. A mouse or keyboard press
 * still acts on click.
 */
export function usePress(action: () => void) {
    const pressing = useRef<number | null>(null);
    const pressedAt = useRef(Number.NEGATIVE_INFINITY);
    return {
        onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
            event.preventDefault();
            if (event.pointerType === "mouse" || event.button !== 0) {
                return;
            }
            event.currentTarget.setPointerCapture(event.pointerId);
            pressing.current = event.pointerId;
        },
        onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
            if (pressing.current !== event.pointerId) {
                return;
            }
            pressing.current = null;
            pressedAt.current = event.timeStamp;
            action();
        },
        onPointerCancel: () => {
            pressing.current = null;
        },
        onClick: (event: { readonly timeStamp: number }) => {
            if (event.timeStamp - pressedAt.current < clickAfterPress) {
                return;
            }
            action();
        },
    };
}
