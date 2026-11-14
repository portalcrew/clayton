/** Writes text to the system clipboard. Rejects when the browser refuses, for example without a user gesture. */
export interface Clipboard {
    readonly writeText: (text: string) => Promise<void>;
}

export function createClipboard(navigator: Navigator): Clipboard {
    return { writeText: (text) => navigator.clipboard.writeText(text) };
}
