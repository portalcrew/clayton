import * as v from "valibot";
import {
    apiErrorBodySchema,
    apiPaths,
    type ConnectionTicketResponse,
    type CreateComputerResponse,
    type CreateSharingLinkResponse,
    connectionTicketResponseSchema,
    createComputerResponseSchema,
    createSharingLinkResponseSchema,
    type JoinDeviceResponse,
    joinDeviceResponseSchema,
    type RevocationResponse,
    revocationResponseSchema,
} from "./api.ts";
import { ClaytonApiError, ClaytonCancellationError, ClaytonError, ClaytonTimeoutError } from "./errors.ts";
import type { AccessTerm } from "./sharing.ts";

const REQUEST_TIMEOUT_MILLISECONDS = 15_000;

export type Fetch = (request: Request) => Promise<Response>;

/** Typed client for the Clayton Worker's HTTP API, shared by the CLI and Clayton Web. */
export interface ClaytonApi {
    readonly createComputer: (signal: AbortSignal) => Promise<CreateComputerResponse>;
    readonly createSharingLink: (
        computerId: string,
        computerCredential: string,
        term: AccessTerm,
        signal: AbortSignal,
    ) => Promise<CreateSharingLinkResponse>;
    readonly joinDevice: (computerId: string, ticket: string, signal: AbortSignal) => Promise<JoinDeviceResponse>;
    readonly createConnectionTicket: (
        computerId: string,
        deviceCredential: string,
        signal: AbortSignal,
    ) => Promise<ConnectionTicketResponse>;
    readonly revokeAllAccess: (
        computerId: string,
        computerCredential: string,
        signal: AbortSignal,
    ) => Promise<RevocationResponse>;
}

export function createClaytonApi(origin: string, fetch: Fetch): ClaytonApi {
    const call = async <const TSchema extends v.GenericSchema>(
        operation: string,
        path: string,
        options: { readonly credential?: string; readonly body?: unknown },
        schema: TSchema,
        signal: AbortSignal,
    ): Promise<v.InferOutput<TSchema>> => {
        signal.throwIfAborted();
        const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS);
        const headers = new Headers({ accept: "application/json" });
        if (options.credential !== undefined) {
            headers.set("authorization", `Bearer ${options.credential}`);
        }
        if (options.body !== undefined) {
            headers.set("content-type", "application/json");
        }
        let response: Response;
        let body: unknown;
        try {
            response = await fetch(
                new Request(new URL(path, origin), {
                    method: "POST",
                    headers,
                    signal: AbortSignal.any([signal, timeout]),
                    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
                }),
            );
            body = await response.json().catch(() => null);
        } catch (cause) {
            if (signal.aborted) {
                throw new ClaytonCancellationError({ cause });
            }
            if (timeout.aborted) {
                throw new ClaytonTimeoutError(operation, { cause });
            }
            throw new ClaytonError("network_unavailable", `Could not reach Clayton (${operation})`, { cause });
        }
        if (!response.ok) {
            const error = v.safeParse(apiErrorBodySchema, body);
            throw error.success
                ? new ClaytonApiError(error.output.error.code, error.output.error.message, response.status)
                : new ClaytonApiError(
                      "unexpected_response",
                      `Clayton returned HTTP ${response.status}`,
                      response.status,
                  );
        }
        const parsed = v.safeParse(schema, body);
        if (!parsed.success) {
            throw new ClaytonApiError("unexpected_response", `Clayton returned an invalid ${operation} response`, 502);
        }
        return parsed.output;
    };

    return {
        createComputer: (signal) =>
            call("computer creation", apiPaths.computers(), {}, createComputerResponseSchema, signal),
        createSharingLink: (computerId, computerCredential, term, signal) =>
            call(
                "sharing link",
                apiPaths.sharingLinks(computerId),
                { credential: computerCredential, body: { term } },
                createSharingLinkResponseSchema,
                signal,
            ),
        joinDevice: (computerId, ticket, signal) =>
            call("device join", apiPaths.devices(computerId), { body: { ticket } }, joinDeviceResponseSchema, signal),
        createConnectionTicket: (computerId, deviceCredential, signal) =>
            call(
                "connection ticket",
                apiPaths.connectionTickets(computerId),
                { credential: deviceCredential },
                connectionTicketResponseSchema,
                signal,
            ),
        revokeAllAccess: (computerId, computerCredential, signal) =>
            call(
                "access revocation",
                apiPaths.revocations(computerId),
                { credential: computerCredential },
                revocationResponseSchema,
                signal,
            ),
    };
}

/** The WebSocket URL for an HTTP origin and API path. */
export function webSocketUrl(origin: string, path: string, query: Readonly<Record<string, string>> = {}): string {
    const url = new URL(path, origin);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    for (const [name, value] of Object.entries(query)) {
        url.searchParams.set(name, value);
    }
    return url.href;
}
