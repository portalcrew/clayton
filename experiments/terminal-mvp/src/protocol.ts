// Control messages on the WebSockets (browser <-> relay <-> Linux agent).
//
// Terminal output is not part of this protocol: the agent sends raw PTY bytes as
// binary WebSocket messages and the relay forwards them to every viewer unchanged.

export type ViewerCommand =
    | { readonly type: "input"; readonly data: string }
    | { readonly type: "resize"; readonly cols: number; readonly rows: number };

export type ViewerNotice = { readonly type: "agent"; readonly online: boolean };

export const MAX_INPUT_CHARS = 64 * 1024;
export const MAX_OUTPUT_MESSAGE_BYTES = 1024 * 1024;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isDimension = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 1000;

/** Parses one browser control message. Returns null for anything that is not a well-formed command. */
export function parseViewerCommand(raw: string): ViewerCommand | null {
    if (raw.length > MAX_INPUT_CHARS + 64) return null;
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!isObject(value)) return null;
    switch (value.type) {
        case "input":
            if (typeof value.data === "string" && value.data.length > 0 && value.data.length <= MAX_INPUT_CHARS) {
                return { type: "input", data: value.data };
            }
            return null;
        case "resize":
            if (isDimension(value.cols) && isDimension(value.rows)) {
                return { type: "resize", cols: value.cols, rows: value.rows };
            }
            return null;
        default:
            return null;
    }
}
