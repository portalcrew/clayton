import { type LocalRelay, runClayton, startLocalRelay, startSharedTerminal } from "@clayton/test-support";
import { afterAll, beforeAll, expect, test } from "vitest";
import { joinAsViewer, viewerComputerId } from "./support/test-viewer.ts";

let relay: LocalRelay;

beforeAll(async () => {
    relay = await startLocalRelay();
});

afterAll(async () => {
    await relay.close();
});

test("Given a shared shell, When a viewer opens the link and types a command, Then the viewer sees its output", async () => {
    const shared = await startSharedTerminal(relay.origin, ["sh"]);
    try {
        const viewer = await joinAsViewer(shared.link);

        viewer.connection.sendInput("echo clayton-$((40 + 2))\r");

        await viewer.waitForScreen(/clayton-42/u);
    } finally {
        await shared.stop();
    }
});

test("Given a viewer typing in a shared terminal, When a second viewer joins, Then it starts from the same screen", async () => {
    const shared = await startSharedTerminal(relay.origin, ["sh"]);
    try {
        const first = await joinAsViewer(shared.link);
        first.connection.sendInput("echo before-$((1 + 1))\r");
        await first.waitForScreen(/before-2/u);

        const second = await joinAsViewer(await secondLink(relay.origin, shared.stateDirectory));

        await second.waitForScreen(/before-2/u);
    } finally {
        await shared.stop();
    }
});

test("Given a sharing link that was used, When another device opens it, Then Clayton refuses it", async () => {
    const shared = await startSharedTerminal(relay.origin, ["sh"]);
    try {
        await joinAsViewer(shared.link);

        await expect(joinAsViewer(shared.link)).rejects.toMatchObject({ code: "sharing_link_invalid" });
    } finally {
        await shared.stop();
    }
});

/** A second `clayton share` from the same computer issues a fresh link and takes over sharing. */
async function secondLink(relayOrigin: string, stateDirectory: string): Promise<URL> {
    const { readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { createClaytonApi, sharingLink } = await import("@clayton/client");
    const identity: unknown = JSON.parse(await readFile(join(stateDirectory, "identity.json"), "utf8"));
    if (
        typeof identity !== "object" ||
        identity === null ||
        !("computerId" in identity) ||
        !("computerCredential" in identity) ||
        !("encryptionSecret" in identity) ||
        typeof identity.computerId !== "string" ||
        typeof identity.computerCredential !== "string" ||
        typeof identity.encryptionSecret !== "string"
    ) {
        throw new Error("Unexpected identity file");
    }
    const api = createClaytonApi(relayOrigin, fetch);
    const { ticket } = await api.createSharingLink(
        identity.computerId,
        identity.computerCredential,
        "1h",
        AbortSignal.timeout(10_000),
    );
    return new URL(
        sharingLink(relayOrigin, identity.computerId, { ticket, encryptionSecret: identity.encryptionSecret }),
    );
}

test("Given a viewer of a shared terminal, When the owner revokes all access, Then the viewer and the sharing process lose access", async () => {
    const shared = await startSharedTerminal(relay.origin, ["sh"]);
    try {
        const viewer = await joinAsViewer(shared.link);
        viewer.connection.sendInput("echo live-$((2 + 2))\r");
        await viewer.waitForScreen(/live-4/u);

        const revoke = await runClayton(["revoke-all-access"], shared.stateDirectory);

        expect(revoke).toMatchObject({ code: 0, stdout: expect.stringMatching(/lost access/u) });
        expect(await viewer.closed).toEqual({ kind: "access-ended" });
        await expect(
            viewer.api.createConnectionTicket(
                viewerComputerId(shared.link),
                viewer.deviceCredential,
                AbortSignal.timeout(10_000),
            ),
        ).rejects.toMatchObject({
            code: "access_ended",
        });
        await shared.waitForOutput(/Access was revoked/u);
    } finally {
        await shared.stop();
    }
});
