import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin as EsbuildPlugin } from "esbuild";
import type { Plugin } from "vite";

const source = fileURLToPath(new URL("../vendor/orca/src", import.meta.url));
const cryptoRuntime = fileURLToPath(new URL("../packages/web/src/services/orca-browser-crypto.ts", import.meta.url));
const compatibility = fileURLToPath(
    new URL("../packages/web/src/view-models/computer/orca/claude-block-compatibility.ts", import.meta.url),
);
const moduleName = "virtual:clayton-orca-history";
const id = `\0${moduleName}`;

const exports = [
    ["opencodeMessages", "main/native-chat/transcript-history/opencode/transcript-opencode-part-blocks.ts"],
    ["decodeOpenCode2TranscriptRow", "main/native-chat/transcript-history/opencode/transcript-opencode2-sqlite.ts"],
    ["routeNativeChatHref", "shared/native-chat/file-access/native-chat-href-routing.ts"],
    ["decodeSessionMessage", "main/ai-vault/transcripts/session-decoded-message.ts"],
    ["decodeClaudeTranscriptLine", "main/native-chat/transcript-decoding/transcript-line-decoders-claude.ts"],
    ["decodeCodexTranscriptLine", "main/native-chat/transcript-decoding/transcript-line-decoders-codex.ts"],
    ["decodeOmpTranscriptLine", "main/native-chat/transcript-decoding/transcript-line-decoders-omp.ts"],
    ["foldOmpTranscriptTitle", "main/ai-vault/scanners/omp/session-scanner-omp-title.ts"],
    ["decodeGrokTranscriptLine", "main/native-chat/transcript-decoding/transcript-line-decoders-grok.ts"],
    ["nativeChatRowTurnKeys", "shared/native-chat/transcript/turns/native-chat-turn-grouping.ts"],
];

// Only Claude's native decoder needs the saved-history attachment and mixed reasoning presentation.
const claudeSavedBlocks: EsbuildPlugin = {
    name: "clayton-orca-claude-saved-blocks",
    setup(builder) {
        builder.onResolve({ filter: /^\.\/transcript-record-blocks$/ }, (args) =>
            args.importer.endsWith("transcript-line-decoders-claude.ts")
                ? { path: "claude-saved-blocks", namespace: "orca-history" }
                : undefined,
        );
        builder.onLoad({ filter: /^claude-saved-blocks$/, namespace: "orca-history" }, () => ({
            contents: `import { claudeContentBlocks as decode } from "./main/native-chat/transcript-decoding/transcript-record-blocks.ts";
import { claudeToolResultFailed, claudeToolResultText } from "./shared/agent-hook-listener/providers/claude/transcripts/claude-tool-content.ts";
import { savedClaudeBlocks } from ${JSON.stringify(compatibility)};
export const claudeContentBlocks = (content) => savedClaudeBlocks({ decode, resultText: claudeToolResultText, resultFailed: claudeToolResultFailed }, content);`,
            resolveDir: source,
        }));
    },
};

const openCodeBrowser: EsbuildPlugin = {
    name: "clayton-orca-opencode-browser",
    setup(builder) {
        // Reuse the pinned row decoder independently of its synchronous desktop SQLite reader.
        builder.onLoad({ filter: /transcript-opencode2-sqlite\.ts$/ }, async ({ path }) => ({
            contents: `${await readFile(path, "utf8")}\nexport { messageItems as decodeOpenCode2TranscriptRow };`,
            resolveDir: dirname(path),
            loader: "ts",
        }));
        builder.onResolve({ filter: /^node:url$/ }, () => ({
            path: "file-url",
            namespace: "orca-history",
        }));
        builder.onLoad({ filter: /^file-url$/, namespace: "orca-history" }, () => ({
            contents:
                'import { fileUriToFilesystemPath } from "./shared/file-links/file-uri-path.ts";\n' +
                'export function fileURLToPath(value) { const path = fileUriToFilesystemPath(new URL(value)); if (path === null) throw new Error("Invalid file URL"); return path; }',
            resolveDir: source,
        }));
    },
};

export function orcaHistory(): Plugin {
    return {
        name: "clayton-orca-history",
        resolveId: (name) => (name === moduleName ? id : undefined),
        load: async (name) => {
            if (name !== id) {
                return;
            }
            if (!existsSync(source)) {
                throw new Error("Initialize the pinned Orca source with git submodule update --init vendor/orca.");
            }
            const result = await build({
                absWorkingDir: source,
                stdin: {
                    contents: exports.map(([name, path]) => `export { ${name} } from './${path}';`).join("\n"),
                    resolveDir: source,
                },
                bundle: true,
                format: "esm",
                platform: "browser",
                write: false,
                external: ["zod"],
                alias: { "node:crypto": cryptoRuntime },
                inject: [cryptoRuntime],
                plugins: [claudeSavedBlocks, openCodeBrowser],
            });
            const bundled = result.outputFiles[0];
            if (bundled === undefined) {
                throw new Error("Orca history build did not emit a browser module.");
            }
            return bundled.text;
        },
    };
}
