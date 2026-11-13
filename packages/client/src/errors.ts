/** Every failure that crosses a Clayton package, port or protocol boundary carries a stable machine-readable code. */
export class ClaytonError extends Error {
    readonly code: string;

    constructor(code: string, message: string, options: ErrorOptions = {}) {
        super(message, options);
        this.code = code;
        this.name = "ClaytonError";
    }
}

/** A Clayton HTTP API rejected a request with a typed error body. */
export class ClaytonApiError extends ClaytonError {
    readonly status: number;

    constructor(code: string, message: string, status: number, options: ErrorOptions = {}) {
        super(code, message, options);
        this.name = "ClaytonApiError";
        this.status = status;
    }
}

export class ClaytonCancellationError extends ClaytonError {
    constructor(options: ErrorOptions = {}) {
        super("operation_cancelled", "The Clayton operation was cancelled", options);
        this.name = "ClaytonCancellationError";
    }
}

export class ClaytonTimeoutError extends ClaytonError {
    constructor(operation: string, options: ErrorOptions = {}) {
        super("operation_timed_out", `The Clayton operation timed out: ${operation}`, options);
        this.name = "ClaytonTimeoutError";
    }
}
