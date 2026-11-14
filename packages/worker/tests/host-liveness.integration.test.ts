import { apiPaths, generateIdentifier } from "@clayton/client";
import { type LocalRelay, startLocalRelay } from "@clayton/test-support";
import { afterAll, beforeAll, expect, test } from "vitest";
import { joinDevice, openSocket, registerComputer } from "./support/relay-client.ts";

let relay: LocalRelay;

beforeAll(async () => {
    // A short limit stands in for the production 35 seconds; the scenario waits on events, never on a clock.
    relay = await startLocalRelay({ hostSilenceMilliseconds: 1_000 });
});

afterAll(async () => {
    await relay.close();
});

test("Given a host whose connection went silent, When it misses its heartbeats, Then the relay closes it and tells viewers the terminal is offline", async () => {
    const computer = await registerComputer(relay.origin);
    const deviceCredential = await joinDevice(computer);
    const host = await openSocket(relay.origin, apiPaths.host(computer.computerId), {
        headers: { authorization: `Bearer ${computer.computerCredential}` },
    });
    if (host.kind !== "opened") {
        throw new Error("The host socket was refused");
    }
    const hostClosed = new Promise<number>((resolve) => host.socket.once("close", resolve));
    const { connectionTicket } = await computer.api.createConnectionTicket(
        computer.computerId,
        deviceCredential,
        AbortSignal.timeout(10_000),
    );
    const viewer = await openSocket(relay.origin, apiPaths.viewer(computer.computerId), {
        query: { ticket: connectionTicket, channel: generateIdentifier() },
    });
    if (viewer.kind !== "opened") {
        throw new Error("The viewer socket was refused");
    }
    const presence: string[] = [JSON.parse(await viewer.firstMessage).type];
    const offline = new Promise<void>((resolve) =>
        viewer.socket.on("message", (data) => {
            presence.push(JSON.parse(data.toString()).type);
            if (presence.at(-1) === "host.offline") {
                resolve();
            }
        }),
    );

    await offline;

    expect(presence).toEqual(["host.online", "host.offline"]);
    expect(await hostClosed).toBe(4005);
});
