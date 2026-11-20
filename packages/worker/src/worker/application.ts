import { apiPaths, computerIdSchema, generateIdentifier, generateSecret, sha256Hex } from "@clayton/client";
import { Hono } from "hono";
import * as v from "valibot";
import { type CloudBindings, type RelayBindings, relayBindings } from "../contracts/bindings.ts";
import { CLIENT_LOCATION_HEADER, encodeClientLocation, locateRequest } from "../contracts/client-location.ts";
import { errorResponse, RelayError } from "../contracts/relay-error.ts";
import {
    agentGuide,
    agentHelperNotices,
    agentHelperSource,
    asyncApiDocument,
    openApiDocument,
    setupGuide,
    windowsUiaScript,
} from "./instructions/agent-documents.ts";

type WorkerEnvironment = { readonly Bindings: CloudBindings; readonly Variables: { readonly relay: RelayBindings } };

/**
 * The stateless public tier. It validates the request's origin and target, creates Computers, and forwards every
 * Computer-scoped request to that Computer's Durable Object.
 */
export function createApplication() {
    const app = new Hono<WorkerEnvironment>();

    app.use("/api/*", async (context, next) => {
        const relay = relayBindings(context.env);
        // Browsers always send Origin on these requests; the CLI sends none. A foreign page must not drive the API.
        const origin = context.req.header("origin");
        const allowed = [new URL(context.req.url).origin, new URL(relay.APP_ORIGIN).origin];
        if (origin !== undefined && !allowed.includes(origin)) {
            throw new RelayError("forbidden_origin");
        }
        context.set("relay", relay);
        await next();
    });

    app.get("/api/v1/health", (context) => context.json({ status: "ok" }));

    // Public documents for AI agents. They hold no secrets and may be cached briefly.
    const documentHeaders = { "cache-control": "public, max-age=0, s-maxage=300" } as const;
    app.get("/doc/agent.md", (context) =>
        context.body(agentGuide, 200, { ...documentHeaders, "content-type": "text/markdown; charset=utf-8" }),
    );
    app.get("/doc/setup.md", (context) =>
        context.body(setupGuide(new URL(relayBindings(context.env).APP_ORIGIN).origin), 200, {
            ...documentHeaders,
            "content-type": "text/markdown; charset=utf-8",
        }),
    );
    app.get("/doc/agent/clayton-agent.mjs", (context) =>
        context.body(agentHelperSource, 200, {
            ...documentHeaders,
            "content-type": "text/javascript; charset=utf-8",
            "x-content-type-options": "nosniff",
        }),
    );
    app.get("/doc/agent/THIRD-PARTY-NOTICES.txt", (context) =>
        context.body(agentHelperNotices, 200, { ...documentHeaders, "content-type": "text/plain; charset=utf-8" }),
    );
    app.get("/doc/agent/windows-uia.ps1", (context) =>
        context.body(windowsUiaScript, 200, {
            ...documentHeaders,
            "content-type": "text/plain; charset=utf-8",
            "content-disposition": 'attachment; filename="windows-uia.ps1"',
            "x-content-type-options": "nosniff",
        }),
    );
    app.get("/doc/api/openapi.json", (context) =>
        context.json(openApiDocument(), 200, { ...documentHeaders, "access-control-allow-origin": "*" }),
    );
    app.get("/doc/api/asyncapi.json", (context) =>
        context.json(asyncApiDocument(relayBindings(context.env).APP_ORIGIN), 200, {
            ...documentHeaders,
            "access-control-allow-origin": "*",
        }),
    );

    app.post(apiPaths.computers(), async (context) => {
        const relay = context.get("relay");
        const address = context.req.header("cf-connecting-ip") ?? "unknown";
        const { success } = await relay.COMPUTER_CREATION_LIMITER.limit({ key: address });
        if (!success) {
            throw new RelayError("rate_limited");
        }
        const computerId = generateIdentifier();
        const computerCredential = generateSecret("computerCredential");
        const stub = relay.TERMINAL_RELAY.get(relay.TERMINAL_RELAY.idFromName(computerId));
        await stub.initialize(computerId, await sha256Hex(computerCredential));
        console.log(JSON.stringify({ event: "computer_created" }));
        return context.json({ computerId, computerCredential }, 201);
    });

    app.all("/api/v1/computers/:computerId/*", async (context) => {
        const relay = context.get("relay");
        const computerId = v.safeParse(computerIdSchema, context.req.param("computerId"));
        if (!computerId.success) {
            throw new RelayError("not_found");
        }
        const stub = relay.TERMINAL_RELAY.get(relay.TERMINAL_RELAY.idFromName(computerId.output));
        // Only the Worker states where a request came from; a client-sent value is replaced.
        const forwarded = new Request(context.req.raw);
        forwarded.headers.set(CLIENT_LOCATION_HEADER, encodeClientLocation(locateRequest(context.req.raw)));
        return await stub.fetch(forwarded);
    });

    app.all("/api/*", () => errorResponse(new RelayError("operation_not_found")));

    app.all("*", async (context) => {
        const assets = context.env.ASSETS;
        if (typeof assets === "object" && assets !== null && "fetch" in assets && typeof assets.fetch === "function") {
            const response: unknown = await assets.fetch(context.req.raw);
            if (response instanceof Response) {
                return response;
            }
        }
        return context.notFound();
    });

    app.onError((error) => {
        if (error instanceof RelayError) {
            return errorResponse(error);
        }
        console.error(JSON.stringify({ event: "request_failed", error: String(error) }));
        return errorResponse(new RelayError("internal_error"));
    });

    return app;
}
