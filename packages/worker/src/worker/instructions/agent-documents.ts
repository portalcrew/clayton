import {
    apiErrorBodySchema,
    connectionTicketResponseSchema,
    createSharingLinkRequestSchema,
    createSharingLinkResponseSchema,
    endDeviceResponseSchema,
    hostMessageSchema,
    joinDeviceRequestSchema,
    joinDeviceResponseSchema,
    listDevicesResponseSchema,
    relayToViewerFrameSchema,
    viewerMessageSchema,
    viewerToRelayFrameSchema,
} from "@clayton/client";
import { type JsonSchema, toJsonSchema } from "@valibot/to-json-schema";
import type * as v from "valibot";

export { agentGuide, agentHelperNotices, agentHelperSource, windowsUiaScript } from "./generated/agent-documents.ts";

import { setupGuideTemplate } from "./generated/agent-documents.ts";

/** The setup guide for an agent, with the commands naming the origin that serves it. */
export function setupGuide(origin: string): string {
    return setupGuideTemplate.replaceAll("{{ORIGIN}}", origin);
}

function jsonSchema(schema: v.GenericSchema): JsonSchema {
    // Checks such as credential prefixes have no JSON Schema form; the description says what the relay enforces.
    return toJsonSchema(schema, { target: "draft-2020-12", errorMode: "ignore", typeMode: "output" });
}

type Security = "none" | "computerOrDevice" | "device";

/** One operation an agent may call. The contract test sends each one and proves it reaches a real route. */
interface DocumentedOperation {
    readonly operationId: string;
    readonly method: "get" | "post" | "delete";
    readonly path: string;
    readonly summary: string;
    readonly security: Security;
    readonly request?: v.GenericSchema;
    readonly query?: readonly { readonly name: string; readonly description: string }[];
    readonly success: { readonly status: number; readonly schema?: v.GenericSchema; readonly description: string };
    readonly transport: "http" | "websocket";
}

const COMPUTER_PATH = "/api/v1/computers/{computerId}";

const agentOperations: readonly DocumentedOperation[] = [
    {
        operationId: "joinDevice",
        method: "post",
        path: `${COMPUTER_PATH}/devices`,
        summary:
            "Join with the one-time ticket from a sharing link. Fails with sharing_link_invalid once used or expired.",
        security: "none",
        request: joinDeviceRequestSchema,
        success: {
            status: 201,
            schema: joinDeviceResponseSchema,
            description: "The device credential to keep secret.",
        },
        transport: "http",
    },
    {
        operationId: "listDevices",
        method: "get",
        path: `${COMPUTER_PATH}/devices`,
        summary: "List every device with access, marking the asking device as current.",
        security: "computerOrDevice",
        success: { status: 200, schema: listDevicesResponseSchema, description: "Devices with access." },
        transport: "http",
    },
    {
        operationId: "endDevice",
        method: "delete",
        path: `${COMPUTER_PATH}/devices/{deviceId}`,
        summary: "End a device's access, including the asking device's own. Its terminal connections close at once.",
        security: "computerOrDevice",
        success: { status: 200, schema: endDeviceResponseSchema, description: "The device no longer has access." },
        transport: "http",
    },
    {
        operationId: "createSharingLink",
        method: "post",
        path: `${COMPUTER_PATH}/sharing-links`,
        summary:
            "Create a one-time link for one more device. Its access never outlasts the sharer's; the encryption secret is added to the link's fragment by the sharer, never sent here.",
        security: "computerOrDevice",
        request: createSharingLinkRequestSchema,
        success: { status: 201, schema: createSharingLinkResponseSchema, description: "The link's ticket and terms." },
        transport: "http",
    },
    {
        operationId: "createConnectionTicket",
        method: "post",
        path: `${COMPUTER_PATH}/connection-tickets`,
        summary:
            "Exchange the device credential for a single-use ticket, valid for one minute, to open a viewer socket.",
        security: "device",
        success: {
            status: 201,
            schema: connectionTicketResponseSchema,
            description: "A single-use connection ticket.",
        },
        transport: "http",
    },
    {
        operationId: "openViewer",
        method: "get",
        path: `${COMPUTER_PATH}/viewer`,
        summary: "Upgrade to the encrypted terminal WebSocket described by the AsyncAPI document.",
        security: "none",
        query: [
            { name: "ticket", description: "A connection ticket from createConnectionTicket." },
            { name: "channel", description: "A fresh random 16-byte base64url identifier for this channel." },
        ],
        success: { status: 101, description: "Switching to the WebSocket protocol." },
        transport: "websocket",
    },
];

const SECURITY = {
    none: [],
    computerOrDevice: [{ computerCredential: [] }, { deviceCredential: [] }],
    device: [{ deviceCredential: [] }],
} as const satisfies Record<Security, unknown>;

/** OpenAPI 3.1 for the HTTP operations an agent's helper uses. Server URLs are relative to the document. */
export function openApiDocument(): unknown {
    const paths: Record<string, Record<string, unknown>> = {};
    for (const operation of agentOperations) {
        const parameters = [
            ...[...operation.path.matchAll(/\{(\w+)\}/gu)].map(([, name]) => ({
                name,
                in: "path",
                required: true,
                schema: { type: "string", pattern: "^[A-Za-z0-9_-]{22}$" },
            })),
            ...(operation.query ?? []).map((query) => ({
                name: query.name,
                in: "query",
                required: true,
                description: query.description,
                schema: { type: "string" },
            })),
        ];
        paths[operation.path] = {
            ...paths[operation.path],
            [operation.method]: {
                operationId: operation.operationId,
                summary: operation.summary,
                ...(operation.transport === "websocket" ? { "x-clayton-transport": "websocket" } : {}),
                security: SECURITY[operation.security],
                parameters,
                ...(operation.request === undefined
                    ? {}
                    : {
                          requestBody: {
                              required: true,
                              content: { "application/json": { schema: jsonSchema(operation.request) } },
                          },
                      }),
                responses: {
                    [operation.success.status]: {
                        description: operation.success.description,
                        ...(operation.success.schema === undefined
                            ? {}
                            : { content: { "application/json": { schema: jsonSchema(operation.success.schema) } } }),
                    },
                    default: {
                        description: "A typed error. Branch on error.code, never on the message.",
                        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
                    },
                },
            },
        };
    }
    return {
        openapi: "3.1.0",
        info: {
            title: "Clayton terminal API",
            version: "1",
            description:
                "Operations a device uses to join, manage access and open the encrypted terminal. Terminal contents never cross this API in plaintext; see the AsyncAPI document for the encrypted channel.",
        },
        servers: [{ url: "/" }],
        paths,
        components: {
            schemas: { Error: jsonSchema(apiErrorBodySchema) },
            securitySchemes: {
                computerCredential: {
                    type: "http",
                    scheme: "bearer",
                    description: "The computer's own credential, held only by `clayton share` on that computer.",
                },
                deviceCredential: {
                    type: "http",
                    scheme: "bearer",
                    description: "A device's credential from joinDevice. Keep it secret.",
                },
            },
        },
    };
}

/** AsyncAPI 3 for the viewer WebSocket and the encrypted messages inside its boxes. */
export function asyncApiDocument(origin: string): unknown {
    const url = new URL(origin);
    const box = (description: string) => ({ description, ...jsonSchema(viewerToRelayFrameSchema) });
    return {
        asyncapi: "3.0.0",
        info: {
            title: "Clayton encrypted terminal channel",
            version: "1",
            description: [
                "A viewer opens the socket with a connection ticket and a fresh channel identifier. The relay sends `host.online` or `host.offline`, then forwards `frame`s whose `box` only the host and authorized devices can read.",
                'Encryption: key = HKDF-SHA256(ikm = the 32-byte secret from the link fragment, salt = UTF-8 computerId, info = "clayton.terminal.aes256gcm.v1") as AES-256-GCM. box = base64url(12-byte IV || ciphertext with tag) of the UTF-8 JSON message. Associated data = UTF-8 of ["clayton.terminal.v1", computerId, direction, channel, seq].join("\\0"), where direction is viewer-to-host or host-to-viewer and seq counts each direction\'s boxes from 0.',
                "Handshake: the viewer sends hello (passive: true for an observer that never changes the terminal size); the host answers challenge; the viewer echoes it in ready; the host sends snapshot and then output. Input is accepted only after ready. A viewer that lists program-status in hello's features also gets status messages: the program's current status right after the snapshot, then each report it makes.",
                "The text heartbeat ping is answered with pong. Close code 4001 means the device's access ended; 4004 means the host rejected the channel.",
            ].join("\n\n"),
        },
        servers: {
            relay: { host: url.host, protocol: url.protocol === "https:" ? "wss" : "ws" },
        },
        channels: {
            viewer: {
                address: "/api/v1/computers/{computerId}/viewer",
                parameters: { computerId: { description: "The Computer's identifier from the sharing link path." } },
                messages: {
                    viewerFrame: { $ref: "#/components/messages/viewerFrame" },
                    relayFrame: { $ref: "#/components/messages/relayFrame" },
                },
            },
        },
        operations: {
            sendViewerFrame: {
                action: "send",
                channel: { $ref: "#/channels/viewer" },
                messages: [{ $ref: "#/channels/viewer/messages/viewerFrame" }],
            },
            receiveRelayFrame: {
                action: "receive",
                channel: { $ref: "#/channels/viewer" },
                messages: [{ $ref: "#/channels/viewer/messages/relayFrame" }],
            },
        },
        components: {
            messages: {
                viewerFrame: {
                    summary: "An encrypted viewer message for the host.",
                    payload: box("A JSON text frame. Decrypted, `box` is a ViewerMessage."),
                },
                relayFrame: {
                    summary: "Host presence, or an encrypted host message.",
                    payload: jsonSchema(relayToViewerFrameSchema),
                },
            },
            schemas: {
                ViewerMessage: jsonSchema(viewerMessageSchema),
                HostMessage: jsonSchema(hostMessageSchema),
            },
        },
    };
}
