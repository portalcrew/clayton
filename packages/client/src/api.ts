import * as v from "valibot";
import { identifierSchema, secretSchema } from "./identifiers.ts";
import { accessTermSchema } from "./sharing.ts";

/** HTTP and WebSocket contracts between the Clayton Worker, the CLI and Clayton Web. */
export const API_PREFIX = "/api/v1";

export const apiPaths = {
    computers: () => `${API_PREFIX}/computers`,
    sharingLinks: (computerId: string) => `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/sharing-links`,
    devices: (computerId: string) => `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/devices`,
    connectionTickets: (computerId: string) =>
        `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/connection-tickets`,
    revocations: (computerId: string) => `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/revocations`,
    host: (computerId: string) => `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/host`,
    viewer: (computerId: string) => `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/viewer`,
} as const;

export const createComputerResponseSchema = v.object({
    computerId: identifierSchema,
    computerCredential: secretSchema("computerCredential"),
});
export type CreateComputerResponse = v.InferOutput<typeof createComputerResponseSchema>;

export const createSharingLinkRequestSchema = v.object({ term: accessTermSchema });
export type CreateSharingLinkRequest = v.InferOutput<typeof createSharingLinkRequestSchema>;

export const createSharingLinkResponseSchema = v.object({
    ticket: secretSchema("sharingTicket"),
    expiresAt: v.pipe(v.number(), v.integer()),
});
export type CreateSharingLinkResponse = v.InferOutput<typeof createSharingLinkResponseSchema>;

export const joinDeviceRequestSchema = v.object({ ticket: secretSchema("sharingTicket") });
export type JoinDeviceRequest = v.InferOutput<typeof joinDeviceRequestSchema>;

export const joinDeviceResponseSchema = v.object({
    deviceId: identifierSchema,
    deviceCredential: secretSchema("deviceCredential"),
    accessExpiresAt: v.pipe(v.number(), v.integer()),
});
export type JoinDeviceResponse = v.InferOutput<typeof joinDeviceResponseSchema>;

export const connectionTicketResponseSchema = v.object({
    connectionTicket: secretSchema("connectionTicket"),
    expiresAt: v.pipe(v.number(), v.integer()),
});
export type ConnectionTicketResponse = v.InferOutput<typeof connectionTicketResponseSchema>;

export const revocationResponseSchema = v.object({
    computerCredential: secretSchema("computerCredential"),
});
export type RevocationResponse = v.InferOutput<typeof revocationResponseSchema>;

export const apiErrorCodes = [
    "invalid_request",
    "unauthorized",
    "forbidden_origin",
    "not_found",
    "sharing_link_invalid",
    "access_ended",
    "rate_limited",
    "internal_error",
] as const;
export type ApiErrorCode = (typeof apiErrorCodes)[number];

export const apiErrorBodySchema = v.object({
    error: v.object({ code: v.string(), message: v.string() }),
});
export type ApiErrorBody = { readonly error: { readonly code: ApiErrorCode; readonly message: string } };
