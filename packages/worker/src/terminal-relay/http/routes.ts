import {
    createSharingLinkRequestSchema,
    credentialRotationRequestSchema,
    identifierSchema,
    joinDeviceRequestSchema,
    revocationRequestSchema,
    secretSchema,
} from "@clayton/client";
import { Hono } from "hono";
import * as v from "valibot";
import { CLIENT_LOCATION_HEADER, decodeClientLocation } from "../../contracts/client-location.ts";
import { errorResponse, RelayError } from "../../contracts/relay-error.ts";
import { bearerCredential, isWebSocketUpgrade, readJsonBody } from "../../http/request.ts";
import type { AccessService } from "../service/access-service.ts";
import type { RelayService } from "../service/relay-service.ts";

export interface RelayRouteServices {
    readonly access: AccessService;
    readonly relay: RelayService;
}

const connectionTicketSchema = secretSchema("connectionTicket");
const computerCredentialSchema = secretSchema("computerCredential");
const deviceCredentialSchema = secretSchema("deviceCredential");
/** Credentials that hold access: the Computer's own, or a device's. */
const accessCredentialSchema = v.union([computerCredentialSchema, deviceCredentialSchema]);

function validated<const TSchema extends v.GenericSchema>(
    schema: TSchema,
    value: unknown,
    code: "invalid_request" | "unauthorized",
): v.InferOutput<TSchema> {
    const parsed = v.safeParse(schema, value);
    if (!parsed.success) {
        throw new RelayError(code);
    }
    return parsed.output;
}

/** The Durable Object's routes. The Worker has already checked the origin and the Computer identifier format. */
export function createRelayRoutes(services: RelayRouteServices) {
    const { access, relay } = services;
    const app = new Hono().basePath("/api/v1/computers/:computerId");

    app.use(async (context, next) => {
        access.requireComputer(context.req.param("computerId") ?? "");
        await next();
    });

    app.post("/sharing-links", async (context) => {
        const credential = validated(accessCredentialSchema, bearerCredential(context.req.raw), "unauthorized");
        const body = await readJsonBody(context.req.raw, createSharingLinkRequestSchema);
        return context.json(await access.createSharingLink(credential, body), 201);
    });

    app.post("/devices", async (context) => {
        const body = await readJsonBody(context.req.raw, joinDeviceRequestSchema);
        const location = decodeClientLocation(context.req.header(CLIENT_LOCATION_HEADER) ?? null);
        return context.json(await access.joinDevice(body.ticket, { label: body.label ?? null, location }), 201);
    });

    app.get("/devices", async (context) => {
        const credential = validated(accessCredentialSchema, bearerCredential(context.req.raw), "unauthorized");
        return context.json({ devices: await access.listDevices(credential) });
    });

    app.delete("/devices/:deviceId", async (context) => {
        const credential = validated(accessCredentialSchema, bearerCredential(context.req.raw), "unauthorized");
        const deviceId = validated(identifierSchema, context.req.param("deviceId"), "invalid_request");
        await access.endDevice(credential, deviceId);
        relay.endDevice(deviceId);
        return context.json({ status: "ended" });
    });

    app.post("/connection-tickets", async (context) => {
        const credential = validated(deviceCredentialSchema, bearerCredential(context.req.raw), "unauthorized");
        return context.json(await access.createConnectionTicket(credential), 201);
    });

    app.post("/revocations", async (context) => {
        const credential = validated(computerCredentialSchema, bearerCredential(context.req.raw), "unauthorized");
        // CLIs before successors send no body; they get a credential the relay generates.
        const body =
            context.req.header("content-length") === undefined || context.req.header("content-length") === "0"
                ? {}
                : await readJsonBody(context.req.raw, revocationRequestSchema);
        const response = await access.revokeAllAccess(credential, body.successor);
        relay.endAllAccess();
        return context.json(response, 201);
    });

    app.post("/credential-rotations", async (context) => {
        const credential = validated(computerCredentialSchema, bearerCredential(context.req.raw), "unauthorized");
        const body = await readJsonBody(context.req.raw, credentialRotationRequestSchema);
        return context.json({ rotatedAt: await access.rotateComputerCredential(credential, body.successor) }, 201);
    });

    app.get("/host", async (context) => {
        if (!isWebSocketUpgrade(context.req.raw)) {
            throw new RelayError("invalid_request");
        }
        const credential = validated(computerCredentialSchema, bearerCredential(context.req.raw), "unauthorized");
        // Authentication and acceptance run without I/O between them, so a revocation cannot slip in between.
        await access.authenticateComputer(credential);
        return await relay.acceptHost();
    });

    app.get("/viewer", async (context) => {
        if (!isWebSocketUpgrade(context.req.raw)) {
            throw new RelayError("invalid_request");
        }
        const ticket = validated(connectionTicketSchema, context.req.query("ticket"), "unauthorized");
        const channel = validated(identifierSchema, context.req.query("channel"), "invalid_request");
        const admitted = await access.admitViewer(ticket);
        return await relay.acceptViewer(channel, admitted.deviceId, admitted.accessExpiresAt);
    });

    app.notFound(() => errorResponse(new RelayError("operation_not_found")));
    app.onError((error) => {
        if (error instanceof RelayError && error.code === "credential_reused") {
            // Locking the Computer ended every access; whoever is still connected must go too.
            relay.endAllAccess();
        }
        if (error instanceof RelayError) {
            return errorResponse(error);
        }
        console.error(JSON.stringify({ event: "relay_request_failed", error: String(error) }));
        return errorResponse(new RelayError("internal_error"));
    });
    return app;
}
