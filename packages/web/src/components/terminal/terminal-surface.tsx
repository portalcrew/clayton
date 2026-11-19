import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { attachTerminalScrollIntentTracking } from "virtual:clayton-orca-terminal";
import { TERMINAL_SCROLLBACK_ROWS, type TerminalSize } from "@clayton/client";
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
        <div className="relative h-full w-full overflow-hidden rounded-md bg-terminal shadow-module">
            <div data-testid={dataTestId.terminalSurface} className="h-full w-full overflow-auto bg-terminal p-3">
                <div ref={container} className="h-full w-full [&_.xterm-screen]:[touch-action:pan-x_pinch-zoom]" />
            </div>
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
