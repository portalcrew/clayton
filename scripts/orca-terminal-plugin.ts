import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import type { Plugin } from "vite";

const moduleName = "virtual:clayton-orca-terminal";
const resolved = `\0${moduleName}`;
const source = new URL("../vendor/orca/src/renderer/src/lib/pane-manager/terminal-scroll/", import.meta.url);

export function orcaTerminal(): Plugin {
    return {
        name: "clayton-orca-terminal",
        resolveId: (id) => (id === moduleName ? resolved : undefined),
        load: async (id) => {
            if (id !== resolved) {
                return;
            }
            const contents = [
                `export { captureTerminalStructuralScrollIntent, isTerminalStructuralScrollIntentCurrent, markTerminalFollowOutput, restoreTerminalStructuralScrollIntent, syncTerminalScrollIntentFromViewport } from './terminal-scroll-intent.ts';`,
                `export { attachTerminalScrollIntentTracking } from './terminal-scroll-intent-dom-tracking.ts';`,
                `export { beginTerminalScrollIntentBufferRebuild, endTerminalScrollIntentBufferRebuild } from './terminal-scroll-intent-rebuild.ts';`,
                `export { clampTerminalViewportY } from './terminal-scroll-buffer-snapshot.ts';`,
            ].join("\n");
            const result = await build({
                stdin: { contents, resolveDir: fileURLToPath(source) },
                bundle: true,
                format: "esm",
                platform: "browser",
                tsconfigRaw: {},
                write: false,
            });
            return result.outputFiles[0]?.text;
        },
    };
}
