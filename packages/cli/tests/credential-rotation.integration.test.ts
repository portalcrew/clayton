import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createClaytonApi, generateSecret } from "@clayton/client";
import {
    computerIdFromLink,
    type LocalRelay,
    openPrimaryTerminal,
    runClayton,
    startLocalRelay,
    startSharedTerminal,
    temporaryStateDirectory,
    testShell,
} from "@clayton/test-support";
import { afterAll, beforeAll, expect, test } from "vitest";
import { joinAsViewer, joinDevice } from "./support/test-viewer.ts";

let relay: LocalRelay;

beforeAll(async () => {
    relay = await startLocalRelay();
});

afterAll(async () => {
    await relay.close();
});

/** The identity file the CLI keeps for the scenario's relay, as a thief who copied it would read it. */
async function identityFile(stateDirectory: string) {
    const directory = join(stateDirectory, "management", "identities");
    const path = join(directory, (await readdir(directory)).find((name) => name.endsWith(".json")) ?? "");
    const identity: Record<string, unknown> = JSON.parse(await readFile(path, "utf8"));
    return {
        path,
        identity,
        computerId: String(identity["computerId"]),
        credential: String(identity["computerCredential"]),
    };
}

test.skipIf(process.platform === "win32")(
    "Given a computer whose credential someone copied, When its host has since rotated it and the copy is used, Then every device loses access and the next share registers the computer again",
    async () => {
        await using state = await temporaryStateDirectory();
        const first = await startSharedTerminal(relay.origin, testShell.command, { stateDirectory: state.path });
        await first.stop();
        const copied = await identityFile(state.path);
        await using shared = await startSharedTerminal(relay.origin, testShell.command, { stateDirectory: state.path });
        const device = await joinDevice(await computerInvitation(relay.origin, state.path));
        expect((await identityFile(state.path)).credential).not.toBe(copied.credential);

        const stolen = createClaytonApi(relay.origin, fetch).createSharingLink(
            copied.computerId,
            copied.credential,
            { term: "1h" },
            AbortSignal.timeout(10_000),
        );

        await expect(stolen).rejects.toMatchObject({ code: "credential_reused" });
        expect(await device.canConnect()).toBe(false);
        await shared.waitForStatus(null);
        const again = await runClayton(["share", "--relay", relay.origin], state.path);
        expect(again.code).toBe(0);
        const link = new URL(/(https?:\/\/\S+\/computer\/\S+#\S+)/u.exec(again.stdout)?.[1] ?? "");
        expect(computerIdFromLink(link)).not.toBe(copied.computerId);
        const viewer = await joinAsViewer(await openPrimaryTerminal(link));
        viewer.connection.sendInput(`${testShell.printSum("anew", 1, 1)}\r`);
        await viewer.waitForScreen(/anew-2/u);
    },
);

test("Given a rotation the relay applied before the host could save it, When the computer shares again, Then the host finishes the rotation instead of tripping reuse detection", async () => {
    await using state = await temporaryStateDirectory();
    const first = await startSharedTerminal(relay.origin, testShell.command, { stateDirectory: state.path });
    const earlierDevice = await joinDevice(await computerInvitation(relay.origin, state.path));
    await first.stop();
    const { path, identity, computerId, credential } = await identityFile(state.path);
    // What the host saves before asking the relay, and the relay applying it; then the host is interrupted.
    const successor = generateSecret("computerCredential");
    await writeFile(path, JSON.stringify({ ...identity, pendingRotation: { computerCredential: successor } }), {
        mode: 0o600,
    });
    await createClaytonApi(relay.origin, fetch).rotateComputerCredential(
        computerId,
        credential,
        successor,
        AbortSignal.timeout(10_000),
    );

    await using shared = await startSharedTerminal(relay.origin, testShell.command, { stateDirectory: state.path });

    expect(computerIdFromLink(shared.computerLink)).toBe(computerId);
    expect(await earlierDevice.canConnect()).toBe(true);
    const viewer = await joinAsViewer(shared.link);
    viewer.connection.sendInput(`${testShell.printSum("resumed", 2, 2)}\r`);
    await viewer.waitForScreen(/resumed-4/u);
});

async function computerInvitation(origin: string, directory: string): Promise<URL> {
    const started = await runClayton(["start", "--relay", origin], directory);
    expect(started.code).toBe(0);
    return new URL(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
}
