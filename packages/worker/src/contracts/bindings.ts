import * as v from "valibot";
import type { TerminalRelay } from "../terminal-relay/terminal-relay.ts";
import { RelayError } from "./relay-error.ts";

/** Bindings are configuration, and configuration is untrusted until validated. */
export interface CloudBindings {
    readonly TERMINAL_RELAY?: unknown;
    readonly COMPUTER_CREATION_LIMITER?: unknown;
    readonly APP_ORIGIN?: unknown;
    readonly ASSETS?: unknown;
    readonly HOST_SILENCE_LIMIT_MILLISECONDS?: unknown;
    readonly HOUR_ACCESS_TERM_SECONDS?: unknown;
}

function hasMethods(value: unknown, methods: readonly string[]): boolean {
    return (
        typeof value === "object" &&
        value !== null &&
        methods.every((method) => method in value && typeof Reflect.get(value, method) === "function")
    );
}

export interface RelayBindings {
    readonly TERMINAL_RELAY: DurableObjectNamespace<TerminalRelay>;
    readonly COMPUTER_CREATION_LIMITER: RateLimit;
    readonly APP_ORIGIN: string;
    /** Optional override of how long a host may stay silent, as a decimal string of milliseconds. */
    readonly HOST_SILENCE_LIMIT_MILLISECONDS?: string;
    /** Optional override of how long the one-hour access term lasts, as a decimal string of seconds. */
    readonly HOUR_ACCESS_TERM_SECONDS?: string;
}

const bindingsSchema = v.object({
    TERMINAL_RELAY: v.custom<RelayBindings["TERMINAL_RELAY"]>((value) => hasMethods(value, ["get", "idFromName"])),
    COMPUTER_CREATION_LIMITER: v.custom<RateLimit>((value) => hasMethods(value, ["limit"])),
    APP_ORIGIN: v.pipe(v.string(), v.url()),
});

export function relayBindings(input: CloudBindings): RelayBindings {
    const parsed = v.safeParse(bindingsSchema, input);
    if (!parsed.success) {
        throw new RelayError("internal_error");
    }
    return parsed.output;
}
