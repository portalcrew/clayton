import { BLOCKED_KINDS, PROGRAM_STATES, type ProgramStatus } from "@clayton/client";

/**
 * OSC 7501 program status, which Claude Code and other programs use to say whether they are idle, working or waiting
 * for the person: https://www.superlogical.com/rex/docs/build/program-status. A program reports only after the
 * terminal answers its query, so the host answers on behalf of every viewer.
 */
export const PROGRAM_STATUS_OSC = 7501;

/** The host's answer to a query: it understands every state and kind. */
export const PROGRAM_STATUS_REPLY = `\u001b]7501;?:states=${PROGRAM_STATES.join(",")}:kinds=${BLOCKED_KINDS.join(",")}\u001b\\`;

/** What one OSC 7501 sequence asks of the host. */
export type ProgramStatusSignal =
    | { readonly kind: "query" }
    | { readonly kind: "report"; readonly status: ProgramStatus }
    /** Malformed, over a limit, or about a nested record; the program's own status is unchanged. */
    | { readonly kind: "ignored" };

const MAX_SEQUENCE_LENGTH = 4096;
const MAX_MESSAGE = { encoded: 2732, decoded: 2048 };
const KEY = /^[a-z]{1,16}$/u;
const VALUE = /^[A-Za-z0-9_.,+/=-]*$/u;
const APP = /^[A-Za-z0-9_.+-]{1,32}$/u;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u;
const utf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * Reads the payload of one OSC 7501 sequence, the text after `7501;`. Only the root record, the one without an `id`,
 * is the program's status; nested records, such as an agent's subtasks, are ignored. A report the specification says
 * to discard leaves the status as it was.
 */
export function readProgramStatusSignal(payload: string): ProgramStatusSignal {
    if (payload.length > MAX_SEQUENCE_LENGTH) {
        return { kind: "ignored" };
    }
    if (payload.trim().startsWith("?")) {
        return { kind: "query" };
    }
    const pairs = new Map<string, string>();
    for (const pair of payload.split(":")) {
        const separator = pair.indexOf("=");
        const key = pair.slice(0, separator).trim();
        const value = pair.slice(separator + 1).trim();
        if (separator > 0 && KEY.test(key) && VALUE.test(value)) {
            pairs.set(key, value);
        }
    }
    const state = pairs.get("state");
    if (pairs.has("id") || (state !== "clear" && !isProgramState(state))) {
        return { kind: "ignored" };
    }
    if (state === "clear") {
        return { kind: "report", status: { state: "none" } };
    }
    const kind = pairs.get("kind");
    const progress = Number(pairs.get("progress") ?? Number.NaN);
    const app = pairs.get("app");
    const message = decodeMessage(pairs.get("msg"));
    if (message === null || (app !== undefined && !APP.test(app))) {
        return { kind: "ignored" };
    }
    return {
        kind: "report",
        status: {
            state,
            ...(state === "blocked" && isBlockedKind(kind) ? { kind } : {}),
            ...((state === "working" || state === "blocked") &&
            Number.isInteger(progress) &&
            progress >= 0 &&
            progress <= 100
                ? { progress }
                : {}),
            ...(app === undefined ? {} : { app }),
            ...(message === undefined ? {} : { message }),
        },
    };
}

/** The decoded `msg`, undefined when absent, or null when it must discard the report. */
function decodeMessage(encoded: string | undefined): string | null | undefined {
    if (encoded === undefined || encoded.length === 0) {
        return undefined;
    }
    if (encoded.length > MAX_MESSAGE.encoded || !BASE64.test(encoded) || encoded.length % 4 === 1) {
        return null;
    }
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length > MAX_MESSAGE.decoded) {
        return null;
    }
    try {
        const text = utf8.decode(bytes);
        return [...text].some(isControl) ? null : text;
    } catch {
        return null;
    }
}

function isControl(character: string): boolean {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

function isProgramState(value: string | undefined): value is (typeof PROGRAM_STATES)[number] {
    return PROGRAM_STATES.some((state) => state === value);
}

function isBlockedKind(value: string | undefined): value is (typeof BLOCKED_KINDS)[number] {
    return BLOCKED_KINDS.some((kind) => kind === value);
}
