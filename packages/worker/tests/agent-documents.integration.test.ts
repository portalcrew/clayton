import { createHash } from "node:crypto";
import { type LocalRelay, startLocalRelay } from "@clayton/test-support";
import * as v from "valibot";
import { afterAll, beforeAll, expect, test } from "vitest";
import { joinDevice, registerComputer } from "./support/relay-client.ts";

const APP_ORIGIN = "https://clayton.test";
let relay: LocalRelay;

beforeAll(async () => {
    relay = await startLocalRelay({ appOrigin: APP_ORIGIN });
});

afterAll(async () => {
    await relay.close();
});

/** The part of an OpenAPI document the scenarios rely on: methods and operation identifiers per path. */
const pathsSchema = v.record(v.string(), v.record(v.string(), v.object({ operationId: v.string() })));

async function readJson(path: string): Promise<Record<string, unknown>> {
    const response = await fetch(`${relay.origin}${path}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null) {
        throw new Error(`${path} is not a JSON object`);
    }
    return Object.fromEntries(Object.entries(body));
}

/** Every local `$ref` in a document must point at something in the same document. */
function unresolvedReferences(document: Record<string, unknown>): string[] {
    const missing: string[] = [];
    const resolve = (pointer: string): unknown =>
        pointer
            .slice(2)
            .split("/")
            .reduce<unknown>(
                (node, segment) =>
                    typeof node === "object" && node !== null
                        ? Reflect.get(node, segment.replaceAll("~1", "/"))
                        : undefined,
                document,
            );
    const visit = (node: unknown) => {
        if (Array.isArray(node)) {
            node.forEach(visit);
        } else if (typeof node === "object" && node !== null) {
            for (const [key, value] of Object.entries(node)) {
                if (key === "$ref" && typeof value === "string" && resolve(value) === undefined) {
                    missing.push(value);
                }
                visit(value);
            }
        }
    };
    visit(document);
    return missing;
}

test("Given an AI agent asked to set up Clayton, When it reads the setup guide, Then the command names this origin", async () => {
    const response = await fetch(`${relay.origin}/doc/setup.md`);
    const guide = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(guide).toMatch(/^# Set up Clayton/u);
    expect(guide).toContain(`setup --relay ${APP_ORIGIN} --cwd <absolute-current-working-directory>`);
    expect(guide).toContain("npx --yes @portalcrew/clayton@latest");
    expect(guide).not.toContain("{{");
});

test("Given an AI agent, When it reads the agent guide, Then it learns where to download the helper and how to check it", async () => {
    const response = await fetch(`${relay.origin}/doc/agent.md`);
    const guide = await response.text();
    const helper = await fetch(new URL("/doc/agent/clayton-agent.mjs", relay.origin));
    const helperBytes = new Uint8Array(await helper.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(guide).toMatch(/^# Use a shared Clayton computer/u);
    expect(guide.length).toBeLessThan(16 * 1024);
    expect(guide).not.toContain("{{");
    expect(guide).toContain("[`clayton-agent.mjs`](./agent/clayton-agent.mjs)");
    expect(guide).toContain("./api/openapi.json");
    expect(guide).toContain("./api/asyncapi.json");
    expect(helper.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    const notices = await (await fetch(new URL("/doc/agent/THIRD-PARTY-NOTICES.txt", relay.origin))).text();
    expect(notices).toMatch(/^The Clayton agent helper includes the following third-party software/u);
    expect(notices).toContain("@xterm/headless@");
    expect(guide).toContain(
        `${helperBytes.byteLength} bytes with SHA-256 \`${createHash("sha256").update(helperBytes).digest("hex")}\``,
    );
});

test("Given an AI agent using Windows, When it follows the UI Automation download, Then the script matches the guide", async () => {
    const guideUrl = new URL("/doc/agent.md", relay.origin);
    const guide = await (await fetch(guideUrl)).text();
    const download = /\[`windows-uia.ps1`\]\((\.\/[^)]+)\)/u.exec(guide)?.[1];
    if (download === undefined) {
        throw new Error("The guide names no Windows UI Automation script");
    }
    const response = await fetch(new URL(download, guideUrl));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/plain");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes.byteLength).toBeGreaterThan(0);
    expect(guide).toContain(createHash("sha256").update(bytes).digest("hex"));
});

test("Given an AI agent, When it reads the API contracts, Then they describe every operation and every reference resolves", async () => {
    const openApi = await readJson("/doc/api/openapi.json");
    const asyncApi = await readJson("/doc/api/asyncapi.json");

    expect(openApi).toMatchObject({ openapi: "3.1.0", info: { version: "1" } });
    const operationIds = Object.values(v.parse(pathsSchema, openApi["paths"])).flatMap((methods) =>
        Object.values(methods).map((operation) => operation.operationId),
    );
    expect(operationIds.toSorted()).toEqual(
        [
            "createConnectionTicket",
            "createSharingLink",
            "endDevice",
            "joinDevice",
            "listDevices",
            "openViewer",
        ].toSorted(),
    );
    expect(asyncApi).toMatchObject({
        asyncapi: "3.0.0",
        servers: { relay: { host: "clayton.test", protocol: "wss" } },
    });
    expect(JSON.stringify(asyncApi)).toContain("clayton.terminal.aes256gcm.v1");
    expect(unresolvedReferences(openApi)).toEqual([]);
    expect(unresolvedReferences(asyncApi)).toEqual([]);
});

test("Given the documented operations, When each is called as described, Then each reaches a real route", async () => {
    const computer = await registerComputer(relay.origin);
    const deviceCredential = await joinDevice(computer);
    const openApi = await readJson("/doc/api/openapi.json");
    const paths = Object.entries(v.parse(pathsSchema, openApi["paths"]));

    const outcomes = await Promise.all(
        paths.flatMap(([path, methods]) =>
            Object.keys(methods).map(async (method) => {
                const url = path
                    .replace("{computerId}", computer.computerId)
                    .replace("{deviceId}", "AAAAAAAAAAAAAAAAAAAAAA");
                const response = await fetch(`${relay.origin}${url}`, {
                    method: method.toUpperCase(),
                    headers: { authorization: `Bearer ${deviceCredential}`, "content-type": "application/json" },
                    ...(method === "get" || method === "delete" ? {} : { body: "{}" }),
                });
                const body: unknown = await response.json().catch(() => null);
                return {
                    route: `${method} ${path}`,
                    reached: JSON.stringify(body).includes("operation_not_found") === false,
                };
            }),
        ),
    );

    expect(outcomes.filter((outcome) => !outcome.reached)).toEqual([]);
    const unknown = await fetch(`${relay.origin}/api/v1/computers/${computer.computerId}/no-such-operation`);
    expect(await unknown.json()).toMatchObject({ error: { code: "operation_not_found" } });
});
