import type { ApiErrorCode } from "@clayton/client";

const STATUS: Readonly<Record<ApiErrorCode, number>> = {
    invalid_request: 400,
    operation_not_found: 404,
    unauthorized: 401,
    forbidden_origin: 403,
    not_found: 404,
    sharing_link_invalid: 410,
    device_not_found: 404,
    access_ended: 403,
    credential_reused: 401,
    rate_limited: 429,
    internal_error: 500,
};

const MESSAGES: Readonly<Record<ApiErrorCode, string>> = {
    invalid_request: "The request is not valid.",
    operation_not_found: "Clayton has no such operation.",
    unauthorized: "The credential is missing or not valid.",
    forbidden_origin: "Requests from this origin are not allowed.",
    not_found: "This Computer does not exist.",
    sharing_link_invalid: "This sharing link was already used, has expired, or was revoked.",
    device_not_found: "This device does not exist.",
    access_ended: "This device no longer has access.",
    credential_reused:
        "Someone used a credential this Computer had replaced, so every access ended and the Computer is locked.",
    rate_limited: "Too many requests. Try again in a minute.",
    internal_error: "Clayton could not complete the request.",
};

/** A typed failure of the relay. Its message is safe to show across the trust boundary. */
export class RelayError extends Error {
    readonly code: ApiErrorCode;
    readonly status: number;

    constructor(code: ApiErrorCode, options: ErrorOptions = {}) {
        super(MESSAGES[code], options);
        this.name = "RelayError";
        this.code = code;
        this.status = STATUS[code];
    }
}

export function errorResponse(error: RelayError): Response {
    return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
}
