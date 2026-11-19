import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { attachTerminalScrollIntentTracking } from "virtual:clayton-orca-terminal";
import { TERMINAL_SCROLLBACK_ROWS, type TerminalSize } from "@clayton/client";
import { Keyboard } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { dataTestId } from "../../data-testid.ts";
import type { TerminalSink } from "../../view-models/terminal/terminal-store.ts";
import { Button } from "../ui/button.tsx";
import { createTerminalReplay } from "./terminal-replay.ts";
import { attachTerminalTouch } from "./terminal-touch.ts";

export interface TerminalSurfaceProps {
    readonly bindSink: (sink: TerminalSink) => () => void;
    readonly onInput: (data: string) => void;
    readonly onViewportSize: (size: TerminalSize) => void;
}

/**
 * Draws the shared terminal with xterm.js at the host's size, and reports the size that would fill this screen.
 * The xterm instance is a DOM resource: it is created and disposed with the element.
 */
export function TerminalSurface({ bindSink, onInput, onViewportSize }: TerminalSurfaceProps) {
    const container = useRef<HTMLDivElement>(null);
    const backToLatest = useRef<(viaTouch: boolean) => void>(() => undefined);
    const [readingHistory, setReadingHistory] = useState(false);
    // Null where a pointer is fine; on touch screens, whether the person chose to type into the terminal.
    const [touchTyping, setTouchTyping] = useState<boolean | null>(null);
    const toggleTyping = useRef<(typing: boolean) => void>(() => undefined);
    const typingAtPress = useRef<boolean | null>(null);
    const callbacks = useRef({ onInput, onViewportSize });
    callbacks.current = { onInput, onViewportSize };

    useEffect(() => {
        const element = container.current;
        if (element === null) {
            return;
        }
        const terminal = new Terminal({
            allowProposedApi: false,
            cursorBlink: true,
            fontFamily: '"JetBrains Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
            fontSize: 13,
            scrollback: TERMINAL_SCROLLBACK_ROWS,
            theme: { background: "#0b0d10", foreground: "#e6e8eb", cursor: "#e6e8eb", selectionBackground: "#2c3a5c" },
        });
        const fit = new FitAddon();
        terminal.loadAddon(fit);
        terminal.open(element);
        const screen = element.querySelector<HTMLElement>(".xterm-screen");
        const touch = screen === null ? undefined : attachTerminalTouch(terminal, screen);
        const coarsePointer = window.matchMedia("(pointer: coarse)");
        const tracking = attachTerminalScrollIntentTracking(terminal, element);
        const field = terminal.textarea;
        const fieldListeners = new AbortController();
        // On a touch screen the terminal is for reading until the person asks to type: touching it must not open the
        // keyboard or scroll a focused field into view mid-swipe. Typing goes through the compose box and key bar.
        const readOnly = () => {
            if (field !== undefined) {
                field.readOnly = true;
                field.inputMode = "none";
            }
            setTouchTyping(false);
        };
        if (coarsePointer.matches && field !== undefined) {
            readOnly();
            field.addEventListener("blur", readOnly, { signal: fieldListeners.signal });
            toggleTyping.current = (typing) => {
                field.blur();
                if (typing) {
                    return;
                }
                field.readOnly = false;
                field.inputMode = "text";
                setTouchTyping(true);
                terminal.focus();
            };
        }
        const updateHistoryButton = () => {
            const buffer = terminal.buffer.active;
            setReadingHistory(buffer.type === "normal" && buffer.viewportY < buffer.baseY);
        };
        const scroll = terminal.onScroll(updateHistoryButton);
        const bufferChange = terminal.buffer.onBufferChange(updateHistoryButton);
        const replay = createTerminalReplay(terminal, updateHistoryButton);
        backToLatest.current = (viaTouch) => {
            touch?.stop();
            replay.followLatest();
            if (!viaTouch && !coarsePointer.matches) {
                terminal.focus();
            }
        };
        const input = terminal.onData((data) => callbacks.current.onInput(data));
        const measure = () => {
            const proposed = fit.proposeDimensions();
            if (proposed !== undefined && proposed.cols > 1 && proposed.rows > 0) {
                callbacks.current.onViewportSize({ cols: proposed.cols, rows: proposed.rows });
            }
        };
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        const unbind = bindSink({
            reset: (size, data) => {
                touch?.stop();
                replay.reset(size, data);
            },
            write: replay.write,
            resize: (size) => terminal.resize(size.cols, size.rows),
            acceptsPaste: () => terminal.modes.bracketedPasteMode,
        });
        measure();
        if (!coarsePointer.matches) {
            terminal.focus();
        }
        return () => {
            unbind();
            observer.disconnect();
            backToLatest.current = () => undefined;
            toggleTyping.current = () => undefined;
            fieldListeners.abort();
            touch?.dispose();
            tracking.dispose();
            bufferChange.dispose();
            scroll.dispose();
            input.dispose();
            terminal.dispose();
        };
    }, [bindSink]);

    // xterm.js measures the element it is opened in, padding included, so the padding belongs to the outer scroll
    // area. That area scrolls only when the host's terminal is larger than this screen.
    return (
        <div className="relative h-full w-full overflow-hidden rounded-md bg-terminal shadow-module max-sm:rounded-[12px]">
            <div
                data-testid={dataTestId.terminalSurface}
                className="h-full w-full overflow-auto bg-terminal p-3 max-sm:p-1.5"
            >
                <div ref={container} className="h-full w-full [&_.xterm-screen]:[touch-action:pan-x_pinch-zoom]" />
            </div>
            {touchTyping === null ? null : (
                <button
                    type="button"
                    aria-label="Type in terminal"
                    aria-pressed={touchTyping}
                    title={touchTyping ? "Stop typing in the terminal" : "Type in the terminal"}
                    onPointerDown={(event) => {
                        event.preventDefault();
                        // Some phones blur the field anyway before the click, so remember what the press meant.
                        typingAtPress.current = touchTyping;
                    }}
                    onClick={() => {
                        toggleTyping.current(typingAtPress.current ?? touchTyping);
                        typingAtPress.current = null;
                    }}
                    className="absolute top-3 right-3 inline-flex size-11 items-center justify-center rounded-full border-[1px] border-white/10 bg-white/10 text-white/70 backdrop-blur-[20px] transition-colors duration-150 active:bg-white/20 aria-pressed:border-white aria-pressed:bg-white aria-pressed:text-foreground"
                >
                    <Keyboard aria-hidden="true" className="size-[18px]" />
                </button>
            )}
            {readingHistory ? (
                <Button
                    variant="secondary"
                    className="absolute right-4 bottom-4 border-[1px] border-white bg-white text-foreground shadow-floating hover:bg-surface-subtle"
                    onClick={(event) =>
                        backToLatest.current(
                            "pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch",
                        )
                    }
                >
                    Back to latest output
                </Button>
            ) : null}
        </div>
    );
}
