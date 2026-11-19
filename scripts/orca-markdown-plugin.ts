import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin as EsbuildPlugin } from "esbuild";
import { normalizePath, type Plugin } from "vite";

const orca = fileURLToPath(new URL("../vendor/orca/src", import.meta.url));
const web = fileURLToPath(new URL("../packages/web", import.meta.url));
const moduleName = "virtual:clayton-orca-markdown";
const moduleId = `\0${moduleName}`;

const mathModuleName = "virtual:clayton-orca-markdown-math";
const mathModuleId = `\0${mathModuleName}`;

const historyRuntime = JSON.stringify(join(web, "src/components/history/orca/history-renderer-runtime.tsx"));

const browserModules: Readonly<Record<string, string>> = {
    "@/i18n/i18n": String.raw`export const getIntlLocale = () => "en";
        export const translate = (_key, fallback, params) =>
        params === undefined ? fallback : (params.count === 1 && typeof params.defaultValue_one === "string" ? params.defaultValue_one : fallback).replace(/\{\{(\w+)\}\}/g, (match, key) => String(params[key] ?? match));`,
    "@/i18n/use-translate":
        'import { translate, getIntlLocale } from "@/i18n/i18n"; export const useTranslate = () => translate; export const useIntlLocale = getIntlLocale;',
    "../../../../i18n/use-translate": 'export { useTranslate } from "@/i18n/use-translate";',
    "../../../../lib/class-names": 'export { cn } from "@/lib/class-names";',
    "../actions/NativeChatForkAction": "export const NativeChatForkAction = () => null;",
    "../notices/NativeChatNoticeRow": `export { OrcaSavedNotice as NativeChatNoticeRow } from ${historyRuntime}`,
    "../actions/NativeChatRewindAction": "export const NativeChatRewindAction = () => null;",
    "../../host-access/NativeChatSetupButton": "export const NativeChatSetupButton = () => null;",
    "../../media/text/NativeChatTextAttachments": `export { OrcaSavedTextAttachments as NativeChatTextAttachments } from ${historyRuntime}`,
    "@/components/agent/icons/agent-type-icon": `export { OrcaSavedAgentIcon as AgentTypeIcon } from ${historyRuntime}`,
    "@/lib/agent-session/open/open-agent-message-sender":
        'export const openAgentMessageSender = () => { throw new Error("Saved history cannot open an Orca sender session."); };',
    "../agent-senders/native-chat-agent-message-sender-view":
        'export { useAgentMessageSenderView } from "./native-chat-agent-message-sender-view";',
    "./native-chat-agent-message-sender-view": `import { agentMessageSavedKind, agentMessageSenderView } from "./shared/agent-session/view/messages/agent-message-presentation.ts";
        export const useAgentMessageSenderView = (sender) => agentMessageSenderView(undefined, agentMessageSavedKind(sender));
        export const useAgentMessageSenderOpens = () => false;`,
    "./native-chat-agent-message-sender-label": `import { translate } from "@/i18n/i18n";
        import { agentMessageSenderLabel } from "./shared/agent-session/view/messages/agent-message-presentation.ts";
        export const unnamedSenderLabel = (t = translate) => t("components.native-chat.agentMessage.unnamedSender", "an agent");
        export const useAgentMessageSenderLabel = (sender) => agentMessageSenderLabel({
            localChat: false, snapshotName: sender.name, fallback: unnamedSenderLabel()
        });`,
    "react-i18next": 'import { translate } from "@/i18n/i18n"; export const useTranslation = () => ({ t: translate });',
    "@/components/ui/hover-card":
        'import { HoverCard as Radix } from "radix-ui"; export const HoverCard = Radix.Root, HoverCardContent = Radix.Content, HoverCardTrigger = Radix.Trigger;',
    "@/components/ui/tooltip": `export { OrcaTooltip as Tooltip, OrcaTooltipContent as TooltipContent, OrcaTooltipTrigger as TooltipTrigger, OrcaTooltips as TooltipProvider } from ${historyRuntime}`,
    "./NativeChatBrowserPageButton": "export const NativeChatBrowserRunPageButton = () => null;",
    "../../media/images/NativeChatImageAttachments": `export { OrcaReadImages as NativeChatImageAttachments } from ${historyRuntime}`,
    "./NativeChatMarkdown": 'export { NativeChatMarkdown } from "../../markdown/NativeChatMarkdown";',
    "../markdown/NativeChatMarkdown": 'export { NativeChatMarkdown } from "../../markdown/NativeChatMarkdown";',
    "../markdown/code/NativeChatCodeBlock":
        'export { NativeChatCodeBlock } from "../../markdown/code/NativeChatCodeBlock";',
    "@/components/ui/button": `export { OrcaButton as Button } from ${historyRuntime};`,
    "@/components/ui/collapsible": `export { OrcaCollapsibleContent as CollapsibleContent, OrcaCollapsible as Collapsible, OrcaCollapsibleTrigger as CollapsibleTrigger } from ${historyRuntime};`,
    "@/runtime/native-chat/host-capabilities/structured-agent-session-host-support":
        "export const supportsStructuredAgentSessionItemDetail = async () => false;",
    "@/runtime/native-chat/journal/structured-agent-session-journal-reads":
        'export const readStructuredAgentSessionItem = () => { throw new Error("Saved history has no live Orca journal."); };',
    "../../media/visuals/native-chat-visual-owner":
        'export { useNativeChatVisualOwner } from "@/components/native-chat/media/visuals/native-chat-visual-owner";',
    "@/components/native-chat/media/visuals/native-chat-visual-owner":
        "export const useNativeChatVisualOwner = () => null;",
    "../../markdown/NativeChatMarkdown": `export { OrcaReasoningMarkdown as NativeChatMarkdown } from ${historyRuntime};`,
    "../../markdown/code/NativeChatCodeBlock": `export { TranscriptCodeBlock as NativeChatCodeBlock, TranscriptCodeBlock as NativeChatPlainCodeBlock } from ${JSON.stringify(join(web, "src/components/history/transcript-code-block.tsx"))};`,
    "../../markdown/code/NativeChatHighlightedCode": `export { OrcaHighlightedCode as NativeChatHighlightedCode } from ${historyRuntime};`,
    // Saved transcript slots never contain live receipts, subagent heads, or opened pull requests.
    "../../tools/pull-requests/NativeChatOpenedPullRequestCard":
        "export const NativeChatOpenedPullRequestCard = () => null;",
    "../../subagents/NativeChatSubagentHead": "export const NativeChatSubagentHead = () => null;",
    "../../prompts/NativeChatResolutionReceipt": "export const NativeChatResolutionReceipt = () => null;",
    "saved-tool-run": `export { SavedToolRun as NativeChatToolRun } from ${JSON.stringify(join(web, "src/components/history/transcript-tool.tsx"))};`,
    "saved-tool-diff": `export { diffFromText } from "./shared/native-chat/tools/native-chat-diff.ts";
import { diffFromToolCall as upstream } from "./shared/native-chat/tools/native-chat-diff.ts";
import { editFilesFromBeginPatch, unwrapBeginPatch } from "./shared/native-chat/tools/native-chat-begin-patch.ts";
import { displayPatchFiles } from ${historyRuntime};
export function diffFromToolCall(name, input) {
    const envelope = name === "apply_patch" ? unwrapBeginPatch(input) : null;
    return envelope === null ? upstream(name, input) : displayPatchFiles(editFilesFromBeginPatch(envelope));
}`,
    "../../messages/disclosure/NativeChatCardHideButton":
        'export const NATIVE_CHAT_HIDEABLE_CARD_CLASS = ""; export const NativeChatCardHideButton = () => null;',
    "./MarkdownImageLightbox": `export { TranscriptImage as ExpandableMarkdownImage } from ${JSON.stringify(join(web, "src/components/history/transcript-assets.tsx"))};`,
    "./CommentMermaidBlock": `export { MarkdownMermaid as default } from ${JSON.stringify(join(web, "src/components/history/orca/markdown-mermaid.tsx"))};`,
};

const rendererImports: EsbuildPlugin = {
    name: "clayton-orca-markdown-runtime",
    setup(builder) {
        builder.onResolve({ filter: /.*/ }, async ({ path, importer, kind, pluginData }) => {
            if (pluginData === rendererImports) {
                return;
            }
            if (kind === "dynamic-import" && path === "./chat-markdown-math-typeset") {
                return { path: mathModuleName, external: true };
            }
            const from = normalizePath(importer);
            if (from.endsWith("/NativeChatAssistantMessageRow.tsx") && path === "../../tools/runs/NativeChatToolRun") {
                return {
                    path: "saved-tool-run",
                    namespace: "orca-markdown-runtime",
                };
            }
            // Saved apply_patch payloads use the separate Orca edit envelope parser.
            if (
                (from.endsWith("/NativeChatToolLine.tsx") && path.endsWith("/native-chat-diff")) ||
                (from.endsWith("/native-chat-tool-line-view.ts") && path === "./native-chat-diff")
            ) {
                return { path: "saved-tool-diff", namespace: "orca-markdown-runtime" };
            }
            if (browserModules[path] !== undefined) {
                return { path, namespace: "orca-markdown-runtime" };
            }
            if (path.startsWith("@/")) {
                const binding =
                    path === "@/lib/class-names"
                        ? join(web, "src/components/utils/class-names.ts")
                        : join(orca, "renderer/src", path.slice(2));
                return builder.resolve(binding, { kind, importer, resolveDir: orca, pluginData: rendererImports });
            }
            if (path.startsWith(".")) {
                return;
            }
            // Let Vite load npm dependencies and Clayton components. All rendering shares React
            // and the encrypted file and clipboard contexts with the rest of the application.
            const target = await builder.resolve(path, {
                kind,
                importer,
                resolveDir: web,
                pluginData: rendererImports,
            });
            return target.errors.length > 0
                ? { errors: target.errors }
                : { path: normalizePath(target.path), external: true };
        });
        builder.onLoad({ filter: /NativeChatCopyButton\.tsx$/ }, async ({ path }) => {
            const source = await readFile(path, "utf8");
            const marker = "await window.api.ui.writeClipboardText(text)";
            if (
                !source.includes(marker) ||
                !source.includes("}, [text])") ||
                !source.includes("  const t = useTranslate()")
            ) {
                return { errors: [{ text: "Update the Orca clipboard binding for this upstream revision." }] };
            }
            const clipboard = JSON.stringify(join(web, "src/components/history/transcript-code-block.tsx"));
            return {
                loader: "tsx",
                resolveDir: dirname(path),
                contents: `import { useContext } from "react";
import { TranscriptClipboard } from ${clipboard};
${source
    .replace(
        "  const t = useTranslate()",
        "  const writeClipboardText = useContext(TranscriptClipboard)\n  const t = useTranslate()",
    )
    .replace(marker, "if (!writeClipboardText) return\n      await writeClipboardText(text)")
    .replace("}, [text])", "}, [text, writeClipboardText])")}`,
            };
        });
        builder.onLoad({ filter: /.*/, namespace: "orca-markdown-runtime" }, ({ path }) => {
            const contents = browserModules[path];
            return contents === undefined
                ? { errors: [{ text: `Unknown Orca Markdown runtime module: ${path}` }] }
                : { contents, resolveDir: orca };
        });
    },
};

export function orcaMarkdown(): Plugin {
    return {
        name: "clayton-orca-markdown",
        resolveId(name) {
            if (name === moduleName) {
                return moduleId;
            }
            return name === mathModuleName ? mathModuleId : undefined;
        },
        async load(id) {
            if (id !== moduleId && id !== mathModuleId) {
                return;
            }
            const result = await build({
                absWorkingDir: orca,
                stdin: {
                    contents: (id === mathModuleId
                        ? [
                              'import "katex/dist/katex.min.css";',
                              'export { typesetChatMath } from "./renderer/src/components/comment-markdown/chat-markdown-math-typeset.ts";',
                          ]
                        : [
                              'export { default as CommentMarkdown } from "./renderer/src/components/comment-markdown/CommentMarkdown.tsx";',
                              'export { remarkNativeChatFileDestinations } from "./renderer/src/components/native-chat/markdown/native-chat-markdown-file-destinations.ts";',
                              'export { buildNativeChatTranscriptSlots } from "./renderer/src/components/native-chat/conversation/slots/native-chat-transcript-slots.ts";',
                              'export { NativeChatToolRun } from "./renderer/src/components/native-chat/tools/runs/NativeChatToolRun.tsx";',
                              'export { NativeChatOlderHistoryRow } from "./renderer/src/components/native-chat/viewport/history/NativeChatOlderHistoryRow.tsx";',
                              'export { useNativeChatOlderHistoryAutoload } from "./renderer/src/components/native-chat/viewport/history/use-native-chat-older-history-autoload.ts";',
                              'export { NativeChatJumpToLatest } from "./renderer/src/components/native-chat/viewport/scroll/NativeChatJumpToLatest.tsx";',
                              'export { useNativeChatTranscriptScroll } from "./renderer/src/components/native-chat/viewport/scroll/use-native-chat-transcript-scroll.ts";',
                              'export { useNativeChatReaderScrollInput } from "./renderer/src/components/native-chat/viewport/scroll/native-chat-reader-scroll-input.ts";',
                              'export { useNativeChatTranscriptWindow } from "./renderer/src/components/native-chat/viewport/virtualization/use-native-chat-transcript-window.ts";',
                              'export { NativeChatToolLine } from "./renderer/src/components/native-chat/tools/lines/NativeChatToolLine.tsx";',
                              'export { NativeChatDiffView } from "./renderer/src/components/native-chat/tools/diffs/NativeChatDiffView.tsx";',
                              'export { diffFromText } from "./shared/native-chat/tools/native-chat-diff.ts";',
                              'export { pairNativeChatToolResults } from "./shared/native-chat/tools/native-chat-tool-pairing.ts";',
                              'export { nativeChatTurnDiffs } from "./shared/native-chat/tools/native-chat-turn-diffs.ts";',
                              'export { NativeChatTranscriptRow } from "./renderer/src/components/native-chat/messages/rows/NativeChatTranscriptRow.tsx";',
                              'export { NativeChatDisclosureContext, useNativeChatDisclosure, useNativeChatDisclosures } from "./renderer/src/components/native-chat/messages/disclosure/native-chat-disclosure-store.ts";',
                              'export { formatToolInput, normalizeToolInput } from "./shared/native-chat/tools/native-chat-tool-summary.ts";',
                          ]
                    ).join("\n"),
                    resolveDir: orca,
                },
                bundle: true,
                jsx: "automatic",
                format: "esm",
                platform: "browser",
                write: false,
                plugins: [rendererImports],
            });
            const output = result.outputFiles[0];
            if (output === undefined) {
                throw new Error("Orca Markdown build did not emit a browser module.");
            }
            return output.text;
        },
    };
}
