import { ClaytonError, TERMINAL_KEYS, type TerminalKeyName } from "@clayton/client";

/** Keys an agent can press besides typing text. */
export type Key = TerminalKeyName;

export function keySequences(keys: readonly Key[]): string {
    return keys
        .map((key) => {
            if (!Object.hasOwn(TERMINAL_KEYS, key)) {
                throw new ClaytonError(
                    "invalid_key",
                    `Unknown key "${key}". Use one of: ${Object.keys(TERMINAL_KEYS).join(", ")}`,
                );
            }
            return TERMINAL_KEYS[key];
        })
        .join("");
}
