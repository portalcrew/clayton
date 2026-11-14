/** Named keys and the bytes a terminal program receives for them, shared by the browser key bar and the agent helper. */
export const TERMINAL_KEYS = {
    enter: "\r",
    tab: "\t",
    "shift-tab": "\u001b[Z",
    escape: "\u001b",
    backspace: "\u007f",
    up: "\u001b[A",
    down: "\u001b[B",
    right: "\u001b[C",
    left: "\u001b[D",
    "ctrl-c": "\u0003",
    "ctrl-d": "\u0004",
    "ctrl-z": "\u001a",
} as const;

export type TerminalKeyName = keyof typeof TERMINAL_KEYS;
