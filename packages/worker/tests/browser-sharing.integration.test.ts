import { apiPaths, generateIdentifier } from "@clayton/client";
import { type LocalRelay, startLocalRelay } from "@clayton/test-support";
import { afterAll, beforeAll, expect, test } from "vitest";
import { openSocket, type RegisteredComputer, registerComputer } from "./support/relay-client.ts";

let relay: LocalRelay;

beforeAll(async () => {
    relay = await startLocalRelay();
});

afterAll(async () => {
    await relay.close();
});

const signal = () => AbortSignal.timeout(10_000);

/** A device joined through a link the Computer shared. */
async function deviceOf(computer: RegisteredComputer, term: "1h" | "1d" = "1h", label = "Mac · Chrome") {
    const { ticket } = await computer.api.createSharingLink(
        computer.computerId,
        computer.computerCredential,
        { term },
        signal(),
    );
    return await computer.api.joinDevice(computer.computerId, { ticket, label }, signal());
}

test("Given a device with access, When it shares a link and another person opens it, Then the new device can use the terminal no longer than the sharer", async () => {
    const computer = await registerComputer(relay.origin);
    const sharer = await deviceOf(computer, "1h");

    const link = await computer.api.createSharingLink(
        computer.computerId,
        sharer.deviceCredential,
        { term: "1d" },
        signal(),
    );
    const guest = await computer.api.joinDevice(
        computer.computerId,
        { ticket: link.ticket, label: "iPhone · Safari" },
        signal(),
    );

    expect(link).toMatchObject({ accessExpiresAt: sharer.accessExpiresAt, accessLimitedBySharer: true });
    expect(guest.accessExpiresAt).toBe(sharer.accessExpiresAt);
    await expect(
        computer.api.createConnectionTicket(computer.computerId, guest.deviceCredential, signal()),
    ).resolves.toMatchObject({ connectionTicket: expect.any(String) });
});

test("Given a device with a day of access, When it shares for a day, Then the link is not reported as cut short", async () => {
    const computer = await registerComputer(relay.origin);
    const sharer = await deviceOf(computer, "1d");

    const link = await computer.api.createSharingLink(
        computer.computerId,
        sharer.deviceCredential,
        { term: "1d" },
        signal(),
    );

    expect(link).toMatchObject({ accessExpiresAt: sharer.accessExpiresAt, accessLimitedBySharer: false });
});

test("Given devices added by the computer and by another device, When a device lists devices, Then it sees each one, who added it, and which one it is", async () => {
    const computer = await registerComputer(relay.origin);
    const first = await deviceOf(computer, "1d", "Mac · Chrome");
    const { ticket } = await computer.api.createSharingLink(
        computer.computerId,
        first.deviceCredential,
        { term: "1h" },
        signal(),
    );
    const second = await computer.api.joinDevice(computer.computerId, { ticket, label: "iPhone · Safari" }, signal());

    const devices = await computer.api.listDevices(computer.computerId, second.deviceCredential, signal());

    expect(devices).toEqual([
        expect.objectContaining({
            id: first.deviceId,
            label: "Mac · Chrome",
            addedBy: { kind: "computer" },
            accessExpiresAt: first.accessExpiresAt,
            current: false,
        }),
        expect.objectContaining({
            id: second.deviceId,
            label: "iPhone · Safari",
            addedBy: { kind: "device", label: "Mac · Chrome" },
            current: true,
        }),
    ]);
});

test("Given a device watching the terminal, When another device disconnects it, Then its socket closes and it can no longer connect", async () => {
    const computer = await registerComputer(relay.origin);
    const watcher = await deviceOf(computer);
    const owner = await deviceOf(computer);
    const { connectionTicket } = await computer.api.createConnectionTicket(
        computer.computerId,
        watcher.deviceCredential,
        signal(),
    );
    const socket = await openSocket(relay.origin, apiPaths.viewer(computer.computerId), {
        query: { ticket: connectionTicket, channel: generateIdentifier() },
    });
    if (socket.kind !== "opened") {
        throw new Error("The viewer socket was refused");
    }
    const closed = new Promise<number>((resolve) => socket.socket.once("close", resolve));

    await computer.api.endDevice(computer.computerId, owner.deviceCredential, watcher.deviceId, signal());

    expect(await closed).toBe(4001);
    await expect(
        computer.api.createConnectionTicket(computer.computerId, watcher.deviceCredential, signal()),
    ).rejects.toMatchObject({ code: "access_ended" });
    const remaining = await computer.api.listDevices(computer.computerId, computer.computerCredential, signal());
    expect(remaining.map((device) => device.id)).toEqual([owner.deviceId]);
});

test("Given a device that shared a link nobody opened yet, When the device is disconnected, Then its link no longer works", async () => {
    const computer = await registerComputer(relay.origin);
    const sharer = await deviceOf(computer);
    const { ticket } = await computer.api.createSharingLink(
        computer.computerId,
        sharer.deviceCredential,
        { term: "1h" },
        signal(),
    );

    await computer.api.endDevice(computer.computerId, computer.computerCredential, sharer.deviceId, signal());

    await expect(computer.api.joinDevice(computer.computerId, { ticket }, signal())).rejects.toMatchObject({
        code: "sharing_link_invalid",
    });
});

test("Given a link a device shared, When it chooses another term, Then only the new link works", async () => {
    const computer = await registerComputer(relay.origin);
    const sharer = await deviceOf(computer, "1d");
    const first = await computer.api.createSharingLink(
        computer.computerId,
        sharer.deviceCredential,
        { term: "1h" },
        signal(),
    );

    const second = await computer.api.createSharingLink(
        computer.computerId,
        sharer.deviceCredential,
        { term: "1d", ...(first.linkId === undefined ? {} : { replaces: first.linkId }) },
        signal(),
    );

    await expect(
        computer.api.joinDevice(computer.computerId, { ticket: first.ticket }, signal()),
    ).rejects.toMatchObject({ code: "sharing_link_invalid" });
    await expect(
        computer.api.joinDevice(computer.computerId, { ticket: second.ticket }, signal()),
    ).resolves.toMatchObject({ deviceId: expect.any(String) });
});

test("Given a device, When it ends its own access, Then it can no longer connect or share", async () => {
    const computer = await registerComputer(relay.origin);
    const device = await deviceOf(computer);

    await computer.api.endDevice(computer.computerId, device.deviceCredential, device.deviceId, signal());

    await expect(
        computer.api.createConnectionTicket(computer.computerId, device.deviceCredential, signal()),
    ).rejects.toMatchObject({ code: "access_ended" });
    await expect(
        computer.api.createSharingLink(computer.computerId, device.deviceCredential, { term: "1h" }, signal()),
    ).rejects.toMatchObject({ code: "access_ended" });
});

test("Given a device of another computer, When it lists or disconnects devices here, Then it is refused", async () => {
    const computer = await registerComputer(relay.origin);
    const device = await deviceOf(computer);
    const stranger = await deviceOf(await registerComputer(relay.origin));

    await expect(
        computer.api.listDevices(computer.computerId, stranger.deviceCredential, signal()),
    ).rejects.toMatchObject({ code: "unauthorized" });
    await expect(
        computer.api.endDevice(computer.computerId, stranger.deviceCredential, device.deviceId, signal()),
    ).rejects.toMatchObject({ code: "unauthorized" });
    await expect(
        computer.api.endDevice(computer.computerId, device.deviceCredential, generateIdentifier(), signal()),
    ).rejects.toMatchObject({ code: "device_not_found" });
});

test("Given a request that claims a location, When a device joins, Then Clayton ignores the claim", async () => {
    const computer = await registerComputer(relay.origin);
    const { ticket } = await computer.api.createSharingLink(
        computer.computerId,
        computer.computerCredential,
        { term: "1h" },
        signal(),
    );

    const response = await fetch(`${relay.origin}${apiPaths.devices(computer.computerId)}`, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "clayton-client-location": encodeURIComponent(JSON.stringify({ city: "Forged", country: "ZZ" })),
        },
        body: JSON.stringify({ ticket }),
    });

    expect(response.status).toBe(201);
    const devices = await computer.api.listDevices(computer.computerId, computer.computerCredential, signal());
    expect(devices[0]?.location?.city).not.toBe("Forged");
});
