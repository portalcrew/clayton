/** What sending composed text means for the program in the terminal. */
export type ComposedInput =
    /** Write these chunks, in order. */
    | { readonly kind: "send"; readonly chunks: readonly string[] }
    /** The program does not accept pasted text, so each line would run on its own; the person must confirm. */
    | { readonly kind: "confirm-lines"; readonly lines: readonly string[] };

const PASTE_START = "\u001b[200~";
const PASTE_END = "\u001b[201~";

/**
 * Turns text written in the compose box into terminal input.
 *
 * Control characters other than tab and newline are dropped first, so composed text cannot carry escape sequences;
 * in particular it cannot end a bracketed paste early and type keys of its own. A program that enabled bracketed
 * paste (DECSET 2004), as shells and Claude Code do, receives the text as one paste: it inserts every line instead of
 * running them, and Enter, sent separately, submits it. A program without it receives keystrokes, so text with several
 * lines needs confirmation.
 */
export function composeInput(
    text: string,
    options: { readonly submit: boolean; readonly acceptsPaste: boolean },
): ComposedInput {
    const clean = [...text.replaceAll(/\r\n?/gu, "\n")]
        .filter((character) => character === "\t" || character === "\n" || !isControl(character))
        .join("");
    const enter = options.submit ? ["\r"] : [];
    if (options.acceptsPaste) {
        return { kind: "send", chunks: [`${PASTE_START}${clean.replaceAll("\n", "\r")}${PASTE_END}`, ...enter] };
    }
    const lines = clean.split("\n");
    if (lines.length > 1) {
        return { kind: "confirm-lines", lines };
    }
    return { kind: "send", chunks: [clean, ...enter] };
}

/** C0 and C1 control characters, DEL included: the characters that start or end escape sequences. */
function isControl(character: string): boolean {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

/** The keystrokes that type each line and run it, for a program the person confirmed should receive them. */
export function typeLines(lines: readonly string[], submit: boolean): readonly string[] {
    return lines.map((line, index) => (index < lines.length - 1 || submit ? `${line}\r` : line));
}
