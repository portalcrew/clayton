import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { TerminalSize } from "@clayton/client";
import { useEffect, useRef } from "react";
import { dataTestId } from "../../data-testid.ts";
import type { TerminalSink } from "../../view-models/terminal/terminal-store.ts";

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
            scrollback: 5000,
            theme: { background: "#0b0d10", foreground: "#e6e8eb", cursor: "#7ee2a8", selectionBackground: "#2c3440" },
        });
        const fit = new FitAddon();
        terminal.loadAddon(fit);
        terminal.open(element);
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
                terminal.reset();
                terminal.resize(size.cols, size.rows);
                terminal.write(data);
            },
            write: (data) => terminal.write(data),
            resize: (size) => terminal.resize(size.cols, size.rows),
            acceptsPaste: () => terminal.modes.bracketedPasteMode,
        });
        measure();
        terminal.focus();
        return () => {
            unbind();
            observer.disconnect();
            input.dispose();
            terminal.dispose();
        };
    }, [bindSink]);

    // xterm.js measures the element it is opened in, padding included, so the padding belongs to the outer scroll
    // area. That area scrolls only when the host's terminal is larger than this screen.
    return (
        <div data-testid={dataTestId.terminalSurface} className="h-full w-full overflow-auto bg-[#0b0d10] p-2">
            <div ref={container} className="h-full w-full" />
        </div>
    );
}
