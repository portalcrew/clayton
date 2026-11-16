import { generateSecret } from "@clayton/client";
import { type LocalRelay, startLocalRelay } from "@clayton/test-support";
import { afterAll, beforeAll, expect, test } from "vitest";
import { joinDevice, type RegisteredComputer, registerComputer } from "./support/relay-client.ts";

let relay: LocalRelay;

beforeAll(async () => {
    relay = await startLocalRelay();
});

afterAll(async () => {
    await relay.close();
});

const shareWith = (computer: RegisteredComputer, credential: string) =>
    computer.api.createSharingLink(computer.computerId, credential, { term: "1h" }, AbortSignal.timeout(10_000));

const rotate = (computer: RegisteredComputer, credential: string, successor: string) =>
    computer.api.rotateComputerCredential(computer.computerId, credential, successor, AbortSignal.timeout(10_000));

test("Given a Computer, When its host rotates the credential, Then the successor works and devices keep their access", async () => {
    const computer = await registerComputer(relay.origin);
    const deviceCredential = await joinDevice(computer);
    const successor = generateSecret("computerCredential");

    await rotate(computer, computer.computerCredential, successor);

    await expect(shareWith(computer, successor)).resolves.toMatchObject({ ticket: expect.any(String) });
    await expect(
        computer.api.createConnectionTicket(computer.computerId, deviceCredential, AbortSignal.timeout(10_000)),
    ).resolves.toMatchObject({ connectionTicket: expect.any(String) });
});

test("Given a rotation whose response the host lost, When the host asks for the same rotation again, Then it succeeds without locking the Computer", async () => {
    const computer = await registerComputer(relay.origin);
    const successor = generateSecret("computerCredential");
    await rotate(computer, computer.computerCredential, successor);

    await rotate(computer, computer.computerCredential, successor);

    await expect(shareWith(computer, successor)).resolves.toMatchObject({ ticket: expect.any(String) });
});

test("Given a rotated credential, When someone uses the replaced one, Then every access ends and no credential works again", async () => {
    const computer = await registerComputer(relay.origin);
    const deviceCredential = await joinDevice(computer);
    const successor = generateSecret("computerCredential");
    await rotate(computer, computer.computerCredential, successor);

    await expect(shareWith(computer, computer.computerCredential)).rejects.toMatchObject({ code: "credential_reused" });

    await expect(shareWith(computer, successor)).rejects.toMatchObject({ code: "credential_reused" });
    await expect(
        computer.api.createConnectionTicket(computer.computerId, deviceCredential, AbortSignal.timeout(10_000)),
    ).rejects.toMatchObject({ code: "access_ended" });
    await expect(rotate(computer, successor, generateSecret("computerCredential"))).rejects.toMatchObject({
        code: "credential_reused",
    });
});

test("Given a replaced credential, When someone retries the rotation with a different successor, Then it is reuse", async () => {
    const computer = await registerComputer(relay.origin);
    const successor = generateSecret("computerCredential");
    await rotate(computer, computer.computerCredential, successor);

    await expect(
        rotate(computer, computer.computerCredential, generateSecret("computerCredential")),
    ).rejects.toMatchObject({ code: "credential_reused" });
    await expect(shareWith(computer, successor)).rejects.toMatchObject({ code: "credential_reused" });
});

test("Given a credential the owner revoked, When someone uses it, Then it is refused without locking the Computer", async () => {
    const computer = await registerComputer(relay.origin);
    const successor = generateSecret("computerCredential");
    await rotate(computer, computer.computerCredential, successor);
    const computerCredential = generateSecret("computerCredential");
    await computer.api.revokeAllAccess(
        computer.computerId,
        successor,
        { successor: computerCredential },
        AbortSignal.timeout(10_000),
    );

    await expect(shareWith(computer, successor)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(shareWith(computer, computer.computerCredential)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(shareWith(computer, computerCredential)).resolves.toMatchObject({ ticket: expect.any(String) });
});
