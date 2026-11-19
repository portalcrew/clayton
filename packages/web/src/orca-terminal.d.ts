declare module "virtual:clayton-orca-terminal" {
    import type { IDisposable, Terminal } from "@xterm/xterm";

    interface ScrollIntent {
        readonly kind: "followOutput" | "pinnedViewport";
        readonly bufferType: "normal" | "alternate";
        readonly viewportY: number;
        readonly baseY: number;
        readonly revision: number;
    }

    export function clampTerminalViewportY(viewportY: number, baseY: number): number;
    export function attachTerminalScrollIntentTracking(terminal: Terminal, host: HTMLElement): IDisposable;
    export function beginTerminalScrollIntentBufferRebuild(terminal: Terminal): void;
    export function endTerminalScrollIntentBufferRebuild(terminal: Terminal): void;
    export function captureTerminalStructuralScrollIntent(terminal: Terminal): ScrollIntent | null;
    export function isTerminalStructuralScrollIntentCurrent(terminal: Terminal, intent: ScrollIntent | null): boolean;
    export function syncTerminalScrollIntentFromViewport(terminal: Terminal): void;
    export function markTerminalFollowOutput(terminal: Terminal): void;
    export function restoreTerminalStructuralScrollIntent(
        terminal: Terminal,
        intent: ScrollIntent | null,
        options?: { readonly restoreBy?: "viewportLine" | "bottomOffset" },
    ): void;
}
