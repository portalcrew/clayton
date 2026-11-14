import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createClaytonApi, generateEncryptionSecret, sharingLink } from "@clayton/client";
import {
    computerIdFromLink,
    type LocalRelay,
    runClayton,
    startLocalRelay,
    startSharedTerminal,
    temporaryStateDirectory,
    testShell,
    testShells,
} from "@clayton/test-support";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createIdentityStore } from "../src/state/identity-store.ts";
import { joinAsViewer, joinDevice } from "./support/test-viewer.ts";

let relay: LocalRelay;

beforeAll(async () => {
    relay = await startLocalRelay();
});

afterAll(async () => {
    await relay.close();
});

test.each(testShells)(
    "Given a shared $name, When a viewer opens the link and types a command, Then the viewer sees its output",
    async (shell) => {
        const shared = await startSharedTerminal(relay.origin, shell.command);
        try {
            const viewer = await joinAsViewer(shared.link);

            viewer.connection.sendInput(`${shell.printSum("clayton", 40, 2)}\r`);

            await viewer.waitForScreen(/clayton-42/u);
        } finally {
            await shared.stop();
        }
    },
);

test.each(testShells)(
    "Given a viewer typing in a shared $name, When a second viewer joins, Then it starts from the same screen",
    async (shell) => {
        const shared = await startSharedTerminal(relay.origin, shell.command);
        try {
            const first = await joinAsViewer(shared.link);
            first.connection.sendInput(`${shell.printSum("before", 1, 1)}\r`);
            await first.waitForScreen(/before-2/u);

            const second = await joinAsViewer(await secondLink(relay.origin, shared.stateDirectory));

            await second.waitForScreen(/before-2/u);
        } finally {
            await shared.stop();
        }
    },
);

test("Given a person viewing a shared terminal, When an observer such as an AI agent joins and types, Then the terminal keeps the person's size", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        const person = await joinAsViewer(shared.link, { cols: 80, rows: 24 });
        person.connection.sendInput(`${testShell.printSum("person", 1, 2)}\r`);
        await person.waitForScreen(/person-3/u);
        const observerLink = await secondLink(relay.origin, shared.stateDirectory);

        const observer = await joinAsViewer(observerLink, { cols: 132, rows: 50 }, { passive: true });
        observer.connection.sendInput(`${testShell.printSum("observer", 2, 3)}\r`);
        await person.waitForScreen(/observer-5/u);

        expect(observer.size()).toEqual({ cols: 80, rows: 24 });
        expect(person.size()).toEqual({ cols: 80, rows: 24 });
    } finally {
        await shared.stop();
    }
});

test.runIf(process.platform === "win32")(
    "Given Windows with PowerShell 7 installed, When clayton share runs without a command, Then it shares PowerShell 7",
    async () => {
        const shared = await startSharedTerminal(relay.origin, []);
        try {
            const viewer = await joinAsViewer(shared.link);

            viewer.connection.sendInput('Write-Output ("powershell-" + $PSVersionTable.PSVersion.Major)\r');

            await viewer.waitForScreen(/powershell-7/u);
        } finally {
            await shared.stop();
        }
    },
);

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

test("Given two clayton share processes starting together on a new computer, When the owner revokes all access, Then no device of either keeps access", async () => {
    await using state = await temporaryStateDirectory();
    const stateDirectory = state.path;
    const shares = await Promise.all([
        startSharedTerminal(relay.origin, testShell.command, { stateDirectory }),
        startSharedTerminal(relay.origin, testShell.command, { stateDirectory }),
    ]);
    try {
        const devices = await Promise.all(shares.map((shared) => joinDevice(shared.link)));

        const revoke = await runClayton(["revoke-all-access"], stateDirectory);

        expect(revoke.code).toBe(0);
        expect(await Promise.all(devices.map((device) => device.canConnect()))).toEqual([false, false]);
    } finally {
        await Promise.all(shares.map((shared) => shared.stop()));
    }
});

test("Given a computer that shared through two relays, When the owner revokes all access, Then devices on both relays lose access", async () => {
    const otherRelay = await startLocalRelay();
    await using state = await temporaryStateDirectory();
    const stateDirectory = state.path;
    const onFirst = await startSharedTerminal(relay.origin, testShell.command, { stateDirectory });
    const onSecond = await startSharedTerminal(otherRelay.origin, testShell.command, { stateDirectory });
    try {
        const devices = [await joinDevice(onFirst.link), await joinDevice(onSecond.link)];

        const revoke = await runClayton(["revoke-all-access"], stateDirectory);

        expect(revoke.code).toBe(0);
        expect(await Promise.all(devices.map((device) => device.canConnect()))).toEqual([false, false]);
    } finally {
        await Promise.all([onFirst.stop(), onSecond.stop()]);
        await otherRelay.close();
    }
});

test("Given an installation that saved its identity before identities were kept per relay, When it shares and then revokes all access, Then the earlier Computer's devices lose access", async () => {
    await using state = await temporaryStateDirectory();
    const stateDirectory = state.path;
    const api = createClaytonApi(relay.origin, fetch);
    const computer = await api.createComputer(AbortSignal.timeout(10_000));
    const encryptionSecret = generateEncryptionSecret();
    await writeFile(
        join(stateDirectory, "identity.json"),
        JSON.stringify({ version: 1, relayOrigin: relay.origin, ...computer, encryptionSecret }),
        { mode: 0o600 },
    );
    const { ticket } = await api.createSharingLink(
        computer.computerId,
        computer.computerCredential,
        { term: "1h" },
        AbortSignal.timeout(10_000),
    );
    const earlierDevice = await joinDevice(
        new URL(sharingLink(relay.origin, computer.computerId, { ticket, encryptionSecret })),
    );
    const shared = await startSharedTerminal(relay.origin, testShell.command, { stateDirectory });
    try {
        expect(computerIdFromLink(shared.link)).toBe(computer.computerId);

        const revoke = await runClayton(["revoke-all-access"], stateDirectory);

        expect(revoke.code).toBe(0);
        expect(await earlierDevice.canConnect()).toBe(false);
    } finally {
        await shared.stop();
    }
});

/** Issues another sharing link for the same Computer with the identity `clayton share` saved. */
async function secondLink(relayOrigin: string, stateDirectory: string): Promise<URL> {
    const identity = await createIdentityStore(stateDirectory).read(relayOrigin);
    if (identity === null) {
        throw new Error("clayton share saved no identity");
    }
    const { ticket } = await createClaytonApi(relayOrigin, fetch).createSharingLink(
        identity.computerId,
        identity.computerCredential,
        { term: "1h" },
        AbortSignal.timeout(10_000),
    );
    return new URL(
        sharingLink(relayOrigin, identity.computerId, { ticket, encryptionSecret: identity.encryptionSecret }),
    );
}
