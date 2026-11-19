import { createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import type { HighlightLanguage } from "./orca/code-language.ts";

const grammars = {
    bash: () => import("shiki/langs/shellscript.mjs"),
    css: () => import("shiki/langs/css.mjs"),
    go: () => import("shiki/langs/go.mjs"),
    html: () => import("shiki/langs/html.mjs"),
    javascript: () => import("shiki/langs/javascript.mjs"),
    json: () => import("shiki/langs/json.mjs"),
    powershell: () => import("shiki/langs/powershell.mjs"),
    python: () => import("shiki/langs/python.mjs"),
    rust: () => import("shiki/langs/rust.mjs"),
    sql: () => import("shiki/langs/sql.mjs"),
    typescript: () => import("shiki/langs/typescript.mjs"),
    yaml: () => import("shiki/langs/yaml.mjs"),
};

const core = createHighlighterCore({
    themes: [import("shiki/themes/github-light.mjs")],
    langs: [],
    engine: createJavaScriptRegexEngine(),
});
const registered = new Map<HighlightLanguage, Promise<void>>();

export async function highlightTranscript(code: string, language: HighlightLanguage, signal: AbortSignal) {
    const highlighter = await core;
    signal.throwIfAborted();
    let registration = registered.get(language);
    if (registration === undefined) {
        registration = highlighter.loadLanguage(grammars[language]());
        registered.set(language, registration);
    }
    await registration;
    signal.throwIfAborted();
    const lang = language === "bash" ? "shellscript" : language;
    return highlighter.codeToTokens(code, { lang, theme: "github-light" }).tokens;
}
