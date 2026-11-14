import { apiPaths, generateIdentifier } from "@clayton/client";
import { type LocalRelay, startLocalRelay } from "@clayton/test-support";
import { afterAll, beforeAll, expect, test } from "vitest";
import { joinDevice, openSocket, registerComputer } from "./support/relay-client.ts";

const APP_ORIGIN = "https://clayton.test";
let relay: LocalRelay;

beforeAll(async () => {
    relay = await startLocalRelay({ appOrigin: APP_ORIGIN });
});

afterAll(async () => {
    await relay.close();
});

test("Given a page on another origin, When it calls the Clayton API, Then the request is refused", async () => {
    const response = await fetch(`${relay.origin}${apiPaths.computers()}`, {
        method: "POST",
        headers: { origin: "https://attacker.test" },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "forbidden_origin" } });
});

test("Given a Computer, When someone without its credential asks for a sharing link, Then the request is refused", async () => {
    const computer = await registerComputer(relay.origin);
    const impostor = { ...computer, computerCredential: (await registerComputer(relay.origin)).computerCredential };

    await expect(
        impostor.api.createSharingLink(
            computer.computerId,
            impostor.computerCredential,
            { term: "1h" },
            AbortSignal.timeout(10_000),
        ),
    ).rejects.toMatchObject({ code: "unauthorized", status: 401 });
});

test("Given a Computer that was never created, When a device tries to join it, Then Clayton reports it does not exist", async () => {
    const computer = await registerComputer(relay.origin);
    const { ticket } = await computer.api.createSharingLink(
        computer.computerId,
        computer.computerCredential,
        { term: "1h" },
        AbortSignal.timeout(10_000),
    );

    await expect(
        computer.api.joinDevice(generateIdentifier(), { ticket }, AbortSignal.timeout(10_000)),
    ).rejects.toMatchObject({
        code: "not_found",
    });
});

test("Given a connection ticket that admitted a viewer, When it is used again, Then the second socket is refused", async () => {
    const computer = await registerComputer(relay.origin);
    const deviceCredential = await joinDevice(computer);
    const { connectionTicket } = await computer.api.createConnectionTicket(
        computer.computerId,
        deviceCredential,
        AbortSignal.timeout(10_000),
    );
    const query = { ticket: connectionTicket, channel: generateIdentifier() };

    const first = await openSocket(relay.origin, apiPaths.viewer(computer.computerId), { query });
    const second = await openSocket(relay.origin, apiPaths.viewer(computer.computerId), {
        query: { ...query, channel: generateIdentifier() },
    });

    expect(first.kind).toBe("opened");
    if (first.kind === "opened") {
        expect(JSON.parse(await first.firstMessage)).toEqual({ type: "host.offline" });
        first.socket.close();
    }
    expect(second).toEqual({ kind: "refused", status: 401 });
});

test("Given a viewer socket from another origin, When it connects, Then the upgrade is refused", async () => {
    const computer = await registerComputer(relay.origin);
    const deviceCredential = await joinDevice(computer);
    const { connectionTicket } = await computer.api.createConnectionTicket(
        computer.computerId,
        deviceCredential,
        AbortSignal.timeout(10_000),
    );

    const outcome = await openSocket(relay.origin, apiPaths.viewer(computer.computerId), {
        query: { ticket: connectionTicket, channel: generateIdentifier() },
        headers: { origin: "https://attacker.test" },
    });

    expect(outcome).toEqual({ kind: "refused", status: 403 });
});

test("Given a host socket without the Computer credential, When it connects, Then the upgrade is refused", async () => {
    const computer = await registerComputer(relay.origin);
    const deviceCredential = await joinDevice(computer);

    const outcome = await openSocket(relay.origin, apiPaths.host(computer.computerId), {
        headers: { authorization: `Bearer ${deviceCredential}` },
    });

    expect(outcome).toEqual({ kind: "refused", status: 401 });
});

test("Given a device of a Computer, When the owner revokes all access, Then the device can no longer connect and old links stop working", async () => {
    const computer = await registerComputer(relay.origin);
    const deviceCredential = await joinDevice(computer);
    const { ticket: unusedTicket } = await computer.api.createSharingLink(
        computer.computerId,
        computer.computerCredential,
        { term: "1h" },
        AbortSignal.timeout(10_000),
    );

    const { computerCredential } = await computer.api.revokeAllAccess(
        computer.computerId,
        computer.computerCredential,
        {},
        AbortSignal.timeout(10_000),
    );

    await expect(
        computer.api.createConnectionTicket(computer.computerId, deviceCredential, AbortSignal.timeout(10_000)),
    ).rejects.toMatchObject({ code: "access_ended" });
    await expect(
        computer.api.joinDevice(computer.computerId, { ticket: unusedTicket }, AbortSignal.timeout(10_000)),
    ).rejects.toMatchObject({ code: "sharing_link_invalid" });
    await expect(
        computer.api.createSharingLink(
            computer.computerId,
            computer.computerCredential,
            { term: "1h" },
            AbortSignal.timeout(10_000),
        ),
    ).rejects.toMatchObject({ code: "unauthorized" });
    await expect(
        computer.api.createSharingLink(
            computer.computerId,
            computerCredential,
            { term: "1h" },
            AbortSignal.timeout(10_000),
        ),
    ).resolves.toMatchObject({ ticket: expect.stringMatching(/^clayton_share_v1_/u) });
});

test("Given a CLI that predates successor credentials, When it revokes all access without a body, Then the relay generates the next credential", async () => {
    const computer = await registerComputer(relay.origin);

    const response = await fetch(`${relay.origin}/api/v1/computers/${computer.computerId}/revocations`, {
        method: "POST",
        headers: { authorization: `Bearer ${computer.computerCredential}` },
    });

    expect(response.status).toBe(201);
    const { computerCredential } = await response.json();
    await expect(
        computer.api.createSharingLink(
            computer.computerId,
            computerCredential,
            { term: "1h" },
            AbortSignal.timeout(10_000),
        ),
    ).resolves.toMatchObject({ ticket: expect.stringMatching(/^clayton_share_v1_/u) });
});
