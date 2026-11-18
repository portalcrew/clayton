import { stat } from "node:fs/promises";
import {
    computerIdFromLink,
    type LocalRelay,
    openPrimaryTerminal,
    runClayton,
    startLocalRelay,
    temporaryStateDirectory,
    testShell,
} from "@clayton/test-support";
import { afterAll, beforeAll, expect, test } from "vitest";
import { joinAsViewer } from "./support/test-viewer.ts";

let relay: LocalRelay;

beforeAll(async () => {
    relay = await startLocalRelay();
});

afterAll(async () => {
    await relay.close();
});

/**
 * The CLI arguments from /doc/setup.md, with the working directory filled in. Accept the previous executable prefix
 * and the npm invocation while the documentation is rolled out separately. The scenario runs the current workspace
 * CLI against the local relay; installed-archive acceptance covers distribution.
 */
async function setupCommandFromGuide(cwd: string): Promise<string[]> {
    const guide = await (await fetch(new URL("/doc/setup.md", relay.origin))).text();
    const line = /^(?:clayton|npx --yes @portalcrew\/clayton@latest) (setup .+)$/mu.exec(guide)?.[1];
    if (line === undefined) {
        throw new Error("The setup guide shows no clayton setup command");
    }
    return line
        .split(" ")
        .map((word, index, words) => (words[index - 1] === "--relay" ? relay.origin : word))
        .map((word) => (word === "<absolute-current-working-directory>" ? cwd : word));
}

function parseResult(stdout: string): Record<string, unknown> {
    const lines = stdout.trim().split("\n");
    expect(lines).toHaveLength(1);
    return JSON.parse(lines[0] ?? "");
}

test("Given an agent following the setup guide, When it runs the setup command, Then it gets a link, a private QR code and a running terminal in its directory", async () => {
    await using state = await temporaryStateDirectory();
    await using workspace = await temporaryStateDirectory();
    try {
        const result = await runClayton(await setupCommandFromGuide(workspace.path), state.path);

        expect(result.code).toBe(0);
        const ready = parseResult(result.stdout);
        expect(ready).toMatchObject({
            status: "ready",
            url: expect.stringMatching(/\/computer\/[^#]+#/u),
            expiresAt: expect.any(String),
            accessExpiresAt: expect.any(String),
            qrPath: expect.any(String),
            terminal: { cwd: workspace.path, started: true },
        });
        const qr = await stat(String(ready["qrPath"]));
        expect(qr.size).toBeGreaterThan(0);
        if (process.platform !== "win32") {
            expect(qr.mode & 0o077).toBe(0);
        }
        const viewer = await joinAsViewer(await openPrimaryTerminal(new URL(String(ready["url"]))));
        viewer.connection.sendInput(`${testShell.printSum("setup", 20, 1)}\r`);
        await viewer.waitForScreen(/setup-21/u);

        const again = parseResult((await runClayton(await setupCommandFromGuide(state.path), state.path)).stdout);
        expect(again).toMatchObject({ status: "ready", terminal: { cwd: workspace.path, started: false } });
        expect(computerIdFromLink(new URL(String(again["url"])))).toBe(
            computerIdFromLink(new URL(String(ready["url"]))),
        );
    } finally {
        await runClayton(["stop"], state.path);
    }
});

test("Given an agent that passes a relative working directory, When it runs setup, Then it gets an error to branch on and nothing starts", async () => {
    await using state = await temporaryStateDirectory();

    const result = await runClayton(["setup", "--relay", relay.origin, "--cwd", "relative/dir"], state.path);

    expect(result.code).toBe(1);
    expect(parseResult(result.stdout)).toMatchObject({ status: "error", error: { code: "invalid_cwd" } });
    expect(parseResult((await runClayton(["status", "--json"], state.path)).stdout)).toEqual({ kind: "stopped" });
});
