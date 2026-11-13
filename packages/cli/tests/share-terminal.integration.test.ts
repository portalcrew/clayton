import { createClaytonApi, sharingLink } from "@clayton/client";
import {
    computerIdFromLink,
    type LocalRelay,
    runClayton,
    startLocalRelay,
    startSharedTerminal,
    testShell,
} from "@clayton/test-support";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createIdentityStore } from "../src/state/identity-store.ts";
import { joinAsViewer } from "./support/test-viewer.ts";

let relay: LocalRelay;

beforeAll(async () => {
    relay = await startLocalRelay();
});

afterAll(async () => {
    await relay.close();
});

test("Given a shared shell, When a viewer opens the link and types a command, Then the viewer sees its output", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        const viewer = await joinAsViewer(shared.link);

        viewer.connection.sendInput(`${testShell.printSum("clayton", 40, 2)}\r`);

        await viewer.waitForScreen(/clayton-42/u);
    } finally {
        await shared.stop();
    }
});

test("Given a viewer typing in a shared terminal, When a second viewer joins, Then it starts from the same screen", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        const first = await joinAsViewer(shared.link);
        first.connection.sendInput(`${testShell.printSum("before", 1, 1)}\r`);
        await first.waitForScreen(/before-2/u);

        const second = await joinAsViewer(await secondLink(relay.origin, shared.stateDirectory));

        await second.waitForScreen(/before-2/u);
    } finally {
        await shared.stop();
    }
});

test("Given a sharing link that was used, When another device opens it, Then Clayton refuses it", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        await joinAsViewer(shared.link);

        await expect(joinAsViewer(shared.link)).rejects.toMatchObject({ code: "sharing_link_invalid" });
    } finally {
        await shared.stop();
    }
});

test("Given a viewer of a shared terminal, When the owner revokes all access, Then the viewer and the sharing process lose access", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        const viewer = await joinAsViewer(shared.link);
        viewer.connection.sendInput(`${testShell.printSum("live", 2, 2)}\r`);
        await viewer.waitForScreen(/live-4/u);

        const revoke = await runClayton(["revoke-all-access"], shared.stateDirectory);

        expect(revoke).toMatchObject({ code: 0, stdout: expect.stringMatching(/lost access/u) });
        expect(await viewer.closed).toEqual({ kind: "access-ended" });
        await expect(
            viewer.api.createConnectionTicket(
                computerIdFromLink(shared.link),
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

/** Issues another sharing link for the same Computer with the identity `clayton share` saved. */
async function secondLink(relayOrigin: string, stateDirectory: string): Promise<URL> {
    const identity = await createIdentityStore(stateDirectory).read();
    if (identity === null) {
        throw new Error("clayton share saved no identity");
    }
    const { ticket } = await createClaytonApi(relayOrigin, fetch).createSharingLink(
        identity.computerId,
        identity.computerCredential,
        "1h",
        AbortSignal.timeout(10_000),
    );
    return new URL(
        sharingLink(relayOrigin, identity.computerId, { ticket, encryptionSecret: identity.encryptionSecret }),
    );
}
