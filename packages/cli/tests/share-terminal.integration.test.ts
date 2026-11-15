import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createClaytonApi, generateEncryptionSecret, generateSecret, sharingLink } from "@clayton/client";
import {
    computerIdFromLink,
    type LocalRelay,
    runClayton,
    startLocalRelay,
    startSharedTerminal,
    statusReportingTuiCommand,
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
        await using shared = await startSharedTerminal(relay.origin, shell.command);
        const viewer = await joinAsViewer(shared.link);

        viewer.connection.sendInput(`${shell.printSum("clayton", 40, 2)}\r`);

        await viewer.waitForScreen(/clayton-42/u);
    },
);

test.each(testShells)(
    "Given a viewer typing in a shared $name, When a second viewer joins, Then it starts from the same screen",
    async (shell) => {
        await using shared = await startSharedTerminal(relay.origin, shell.command);
        const first = await joinAsViewer(shared.link);
        first.connection.sendInput(`${shell.printSum("before", 1, 1)}\r`);
        await first.waitForScreen(/before-2/u);

        const second = await joinAsViewer(await secondLink(relay.origin, shared.stateDirectory));

        await second.waitForScreen(/before-2/u);
    },
);

test("Given a person viewing a shared terminal, When an observer such as an AI agent joins and types, Then the terminal keeps the person's size", async () => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    const person = await joinAsViewer(shared.link, { cols: 80, rows: 24 });
    person.connection.sendInput(`${testShell.printSum("person", 1, 2)}\r`);
    await person.waitForScreen(/person-3/u);
    const observerLink = await secondLink(relay.origin, shared.stateDirectory);

    const observer = await joinAsViewer(observerLink, { cols: 132, rows: 50 }, { passive: true });
    observer.connection.sendInput(`${testShell.printSum("observer", 2, 3)}\r`);
    await person.waitForScreen(/observer-5/u);

    expect(observer.size()).toEqual({ cols: 80, rows: 24 });
    expect(person.size()).toEqual({ cols: 80, rows: 24 });
});

// Windows' console drops the terminal's answer to a program's OSC 7501 query, so programs there never report status.
const reportsProgramStatus = process.platform !== "win32";

test.runIf(reportsProgramStatus)(
    "Given a program that reports its status like Claude Code, When it asks for permission and gets it, Then a viewer follows each status",
    async () => {
        await using shared = await startSharedTerminal(relay.origin, statusReportingTuiCommand);
        const viewer = await joinAsViewer(shared.link);
        await viewer.waitForScreen(/Program status: supported/u);
        await viewer.waitForProgramStatus((status) => status.state === "idle");

        viewer.connection.sendInput("g");

        expect(await viewer.waitForProgramStatus((status) => status.state === "blocked")).toEqual({
            state: "blocked",
            kind: "permission",
            app: "status-tui",
            message: "Allow writing notes.txt?",
        });
        viewer.connection.sendInput("y");
        await viewer.waitForProgramStatus((status) => status.state === "done");
    },
);

test.runIf(reportsProgramStatus)(
    "Given a program waiting for permission, When a viewer joins, Then it starts from that status",
    async () => {
        await using shared = await startSharedTerminal(relay.origin, statusReportingTuiCommand);
        const first = await joinAsViewer(shared.link);
        await first.waitForScreen(/Ready/u);
        first.connection.sendInput("g");
        await first.waitForProgramStatus((status) => status.state === "blocked");

        const second = await joinAsViewer(await secondLink(relay.origin, shared.stateDirectory));

        await second.waitForProgramStatus((status) => status.state === "blocked");
        expect(second.programStatuses()).toEqual([expect.objectContaining({ state: "blocked", kind: "permission" })]);
    },
);

test.runIf(reportsProgramStatus)(
    "Given a viewer that predates program status, When the program reports its status, Then the viewer gets only the terminal",
    async () => {
        await using shared = await startSharedTerminal(relay.origin, statusReportingTuiCommand);
        const current = await joinAsViewer(shared.link);
        const earlier = await joinAsViewer(await secondLink(relay.origin, shared.stateDirectory), undefined, {
            followProgramStatus: false,
        });
        await earlier.waitForScreen(/Ready/u);

        earlier.connection.sendInput("g");

        await current.waitForProgramStatus((status) => status.state === "blocked");
        await earlier.waitForScreen(/Allow writing notes\.txt\?/u);
        expect(earlier.programStatuses()).toEqual([]);
    },
);

test.runIf(process.platform === "win32")(
    "Given Windows with PowerShell 7 installed, When clayton share runs without a command, Then it shares PowerShell 7",
    async () => {
        await using shared = await startSharedTerminal(relay.origin, []);
        const viewer = await joinAsViewer(shared.link);

        viewer.connection.sendInput('Write-Output ("powershell-" + $PSVersionTable.PSVersion.Major)\r');

        await viewer.waitForScreen(/powershell-7/u);
    },
);

test("Given a sharing link that was used, When another device opens it, Then Clayton refuses it", async () => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    await joinAsViewer(shared.link);

    await expect(joinAsViewer(shared.link)).rejects.toMatchObject({ code: "sharing_link_invalid" });
});

test("Given a viewer of a shared terminal, When the owner revokes all access, Then the viewer and the sharing process lose access", async () => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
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
    await shared.waitForStatus((status) => status.sharing.kind === "ended" && status.sharing.reason === "revoked");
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
    const firstDevice = await joinDevice(onFirst.link);
    await onFirst.stop();
    const onSecond = await startSharedTerminal(otherRelay.origin, testShell.command, { stateDirectory });
    try {
        const devices = [firstDevice, await joinDevice(onSecond.link)];

        const revoke = await runClayton(["revoke-all-access"], stateDirectory);

        expect(revoke.code).toBe(0);
        expect(await Promise.all(devices.map((device) => device.canConnect()))).toEqual([false, false]);
    } finally {
        await onSecond.stop();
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
    await using shared = await startSharedTerminal(relay.origin, testShell.command, { stateDirectory });
    expect(computerIdFromLink(shared.link)).toBe(computer.computerId);

    const revoke = await runClayton(["revoke-all-access"], stateDirectory);

    expect(revoke.code).toBe(0);
    expect(await earlierDevice.canConnect()).toBe(false);
});

test("Given a revocation the relay applied before the CLI could save its result, When the owner revokes all access again, Then it completes and the computer can share again", async () => {
    await using state = await temporaryStateDirectory();
    const first = await startSharedTerminal(relay.origin, testShell.command, { stateDirectory: state.path });
    const earlierDevice = await joinDevice(first.link);
    await first.stop();
    // What `revoke-all-access` saves before it asks the relay: the successor credential and encryption secret.
    const identityFile = join(state.path, "identities", (await readdir(join(state.path, "identities")))[0] ?? "");
    const identity: Record<string, unknown> = JSON.parse(await readFile(identityFile, "utf8"));
    const successor = generateSecret("computerCredential");
    await writeFile(
        identityFile,
        JSON.stringify({
            ...identity,
            pendingRevocation: { computerCredential: successor, encryptionSecret: generateEncryptionSecret() },
        }),
        { mode: 0o600 },
    );
    // The relay applies it; the CLI is interrupted before saving the outcome.
    const applied = await fetch(
        new URL(`/api/v1/computers/${String(identity["computerId"])}/revocations`, relay.origin),
        {
            method: "POST",
            headers: {
                authorization: `Bearer ${String(identity["computerCredential"])}`,
                "content-type": "application/json",
            },
            body: JSON.stringify({ successor }),
        },
    );
    expect(applied.status).toBe(201);

    const revoke = await runClayton(["revoke-all-access"], state.path);

    expect(revoke).toMatchObject({ code: 0 });
    expect(await earlierDevice.canConnect()).toBe(false);
    await using again = await startSharedTerminal(relay.origin, testShell.command, { stateDirectory: state.path });
    const viewer = await joinAsViewer(again.link);
    viewer.connection.sendInput(`${testShell.printSum("recovered", 2, 3)}\r`);
    await viewer.waitForScreen(/recovered-5/u);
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
