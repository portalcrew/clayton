import * as v from "valibot";
import { identifierSchema, secretSchema } from "./identifiers.ts";
import { accessTermSchema } from "./sharing.ts";

/** HTTP and WebSocket contracts between the Clayton Worker, the CLI and Clayton Web. */
const API_PREFIX = "/api/v1";

export const apiPaths = {
    computers: () => `${API_PREFIX}/computers`,
    sharingLinks: (computerId: string) => `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/sharing-links`,
    devices: (computerId: string) => `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/devices`,
    device: (computerId: string, deviceId: string) =>
        `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/devices/${encodeURIComponent(deviceId)}`,
    connectionTickets: (computerId: string) =>
        `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/connection-tickets`,
    revocations: (computerId: string) => `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/revocations`,
    credentialRotations: (computerId: string) =>
        `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/credential-rotations`,
    host: (computerId: string) => `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/host`,
    viewer: (computerId: string) => `${API_PREFIX}/computers/${encodeURIComponent(computerId)}/viewer`,
} as const;

export const createComputerResponseSchema = v.object({
    computerId: identifierSchema,
    computerCredential: secretSchema("computerCredential"),
});
export type CreateComputerResponse = v.InferOutput<typeof createComputerResponseSchema>;

const timestampSchema = v.pipe(v.number(), v.integer());

/**
 * The Computer or a device with access may share. `replaces` names an unused link the same sharer issued earlier,
 * for example before choosing another term; it stops working when the new one is issued.
 */
export const createSharingLinkRequestSchema = v.object({
    term: accessTermSchema,
    replaces: v.optional(identifierSchema),
});

/**
 * `ticket` and `expiresAt` are what every relay returns. The rest arrived with sharing from the browser; a reader that
 * needs them must handle their absence when it may talk to an older relay.
 */
export const createSharingLinkResponseSchema = v.object({
    ticket: secretSchema("sharingTicket"),
    expiresAt: timestampSchema,
    linkId: v.optional(identifierSchema),
    /** When the device that opens the link loses access. */
    accessExpiresAt: v.optional(timestampSchema),
    /** The sharer's own access ends before the chosen term, so the new device's access ends then too. */
    accessLimitedBySharer: v.optional(v.boolean()),
});
export type CreateSharingLinkResponse = v.InferOutput<typeof createSharingLinkResponseSchema>;

/** How a browser describes itself, such as "Mac · Chrome". Any browser can claim any label; it is only a hint. */
const deviceLabelSchema = v.pipe(v.string(), v.trim(), v.regex(/^[^\p{C}]{1,80}$/u));

export const joinDeviceRequestSchema = v.object({
    ticket: secretSchema("sharingTicket"),
    label: v.optional(deviceLabelSchema),
});

export const joinDeviceResponseSchema = v.object({
    deviceId: identifierSchema,
    deviceCredential: secretSchema("deviceCredential"),
    accessExpiresAt: v.pipe(v.number(), v.integer()),
});
export type JoinDeviceResponse = v.InferOutput<typeof joinDeviceResponseSchema>;

/** A device that holds access now. `current` marks the device that asked. */
const deviceSummarySchema = v.object({
    id: identifierSchema,
    label: v.nullable(v.string()),
    joinedAt: timestampSchema,
    accessExpiresAt: timestampSchema,
    /** Where Cloudflare located the device when it joined. Clayton never stores IP addresses. */
    location: v.nullable(v.object({ city: v.nullable(v.string()), country: v.string() })),
    addedBy: v.variant("kind", [
        v.object({ kind: v.literal("computer") }),
        v.object({ kind: v.literal("device"), label: v.nullable(v.string()) }),
    ]),
    current: v.boolean(),
});
export type DeviceSummary = v.InferOutput<typeof deviceSummarySchema>;

export const listDevicesResponseSchema = v.object({ devices: v.array(deviceSummarySchema) });

export const endDeviceResponseSchema = v.object({ status: v.literal("ended") });

export const connectionTicketResponseSchema = v.object({
    connectionTicket: secretSchema("connectionTicket"),
    expiresAt: v.pipe(v.number(), v.integer()),
});
export type ConnectionTicketResponse = v.InferOutput<typeof connectionTicketResponseSchema>;

/**
 * The caller may name the Computer's next credential. Saving it before asking makes an interrupted revocation safe
 * to finish: the caller already holds the credential the relay switched to. Without it the relay generates one.
 */
export const revocationRequestSchema = v.object({ successor: v.optional(secretSchema("computerCredential")) });

export const revocationResponseSchema = v.object({
    computerCredential: secretSchema("computerCredential"),
});
export type RevocationResponse = v.InferOutput<typeof revocationResponseSchema>;

/**
 * The host replaces its credential with one it generated and saved first. Asking again with the same pair after a
 * lost response succeeds; any other use of the replaced credential is reuse, which locks the Computer.
 */
export const credentialRotationRequestSchema = v.object({ successor: secretSchema("computerCredential") });

export const credentialRotationResponseSchema = v.object({ rotatedAt: v.pipe(v.number(), v.integer()) });

const apiErrorCodes = [
    "invalid_request",
    "operation_not_found",
    "unauthorized",
    "forbidden_origin",
    "not_found",
    "sharing_link_invalid",
    "device_not_found",
    "access_ended",
    /** Someone used a credential the Computer had already replaced; every access ended and the Computer is locked. */
    "credential_reused",
    "rate_limited",
    "internal_error",
] as const;
export type ApiErrorCode = (typeof apiErrorCodes)[number];

export const apiErrorBodySchema = v.object({
    error: v.object({ code: v.string(), message: v.string() }),
});
