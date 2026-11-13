import * as v from "valibot";
import { RelayError } from "../contracts/relay-error.ts";

const MAX_JSON_BODY_BYTES = 16 * 1024;

/** Reads a bounded JSON body as `unknown` and validates it against its schema. */
export async function readJsonBody<const TSchema extends v.GenericSchema>(
    request: Request,
    schema: TSchema,
): Promise<v.InferOutput<TSchema>> {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (!Number.isFinite(declared) || declared > MAX_JSON_BODY_BYTES) {
        throw new RelayError("invalid_request");
    }
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_JSON_BODY_BYTES) {
        throw new RelayError("invalid_request");
    }
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch (cause) {
        throw new RelayError("invalid_request", { cause });
    }
    const parsed = v.safeParse(schema, value);
    if (!parsed.success) {
        throw new RelayError("invalid_request");
    }
    return parsed.output;
}

/** Returns the bearer credential, or throws `unauthorized` when the header is missing or malformed. */
export function bearerCredential(request: Request): string {
    const match = /^Bearer ([A-Za-z0-9_-]{1,256})$/u.exec(request.headers.get("authorization") ?? "");
    if (match?.[1] === undefined) {
        throw new RelayError("unauthorized");
    }
    return match[1];
}

export function isWebSocketUpgrade(request: Request): boolean {
    return request.headers.get("upgrade")?.toLowerCase() === "websocket";
}
