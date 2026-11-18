import { join } from "node:path";
import {
    type LocalRelay,
    openPrimaryTerminal,
    runClayton,
    startLocalRelay,
    startSharedTerminal,
    temporaryStateDirectory,
    testShell,
} from "@clayton/test-support";
import * as pty from "@lydell/node-pty";
import { afterAll, beforeAll, expect, test } from "vitest";
import { joinAsViewer } from "./support/test-viewer.ts";

const entrypoint = process.env["CLAYTON_TEST_CLI_ENTRY"] ?? join(import.meta.dirname, "../src/cli/entrypoint.ts");
let relay: LocalRelay;

beforeAll(async () => {
    relay = await startLocalRelay();
});

afterAll(async () => {
    await relay.close();
});

test("Given a terminal shared by clayton share, When the command has returned, Then the terminal keeps running and the host reports it", async () => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    const viewer = await joinAsViewer(shared.link);

    viewer.connection.sendInput(`${testShell.printSum("after", 1, 2)}\r`);

    await viewer.waitForScreen(/after-3/u);
    expect(shared.output).toMatch(/keeps running in the background/u);
    const status = await runClayton(["status"], shared.stateDirectory);
    expect(status.stdout).toMatch(/is running/u);
    expect(status.stdout).toMatch(/: shared; 1 device\(s\) open/u);
});

test("Given a shared terminal, When clayton share runs again, Then the new link opens the same terminal", async () => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    const first = await joinAsViewer(shared.link);
    first.connection.sendInput(`${testShell.printSum("kept", 2, 3)}\r`);
    await first.waitForScreen(/kept-5/u);

    const again = await runClayton(["share", "--relay", relay.origin, "--", "unused-command"], shared.stateDirectory);

    expect(again.code).toBe(0);
    expect(again.stdout).toMatch(/Sharing the computer with the terminal already running/u);
    const link = /(https?:\/\/\S+\/computer\/\S+#\S+)/u.exec(again.stdout)?.[1] ?? "";
    const second = await joinAsViewer(await openPrimaryTerminal(new URL(link)));
    await second.waitForScreen(/kept-5/u);
});

test("Given a terminal shared through one relay, When clayton share asks for another relay, Then it refuses and the terminal stays shared", async () => {
    const otherRelay = await startLocalRelay();
    try {
        await using shared = await startSharedTerminal(relay.origin, testShell.command);

        const elsewhere = await runClayton(["share", "--relay", otherRelay.origin], shared.stateDirectory);

        expect(elsewhere.code).toBe(1);
        expect(elsewhere.stderr).toMatch(/Stop Clayton before changing the computer/u);
        const viewer = await joinAsViewer(shared.link);
        viewer.connection.sendInput(`${testShell.printSum("still", 3, 3)}\r`);
        await viewer.waitForScreen(/still-6/u);
    } finally {
        await otherRelay.close();
    }
});

test("Given a viewer of a shared terminal, When the owner runs clayton stop, Then the program ends and the host is gone", async () => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    const viewer = await joinAsViewer(shared.link);
    await viewer.waitForScreen(/./u);

    const stopped = await runClayton(["stop"], shared.stateDirectory);

    expect(stopped).toMatchObject({ code: 0, stdout: expect.stringMatching(/host stopped/u) });
    expect((await viewer.closed).kind).not.toBe("closed");
    expect((await runClayton(["status"], shared.stateDirectory)).stdout).toMatch(/not running/u);
    expect((await runClayton(["stop"], shared.stateDirectory)).stdout).toMatch(/was not running/u);
});

test("Given a shared terminal, When the owner attaches a local window, types, and presses Ctrl-], Then both sides see the same terminal and it keeps running", async () => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    const viewer = await joinAsViewer(shared.link);
    viewer.connection.sendInput(`${testShell.printSum("remote", 4, 4)}\r`);
    await viewer.waitForScreen(/remote-8/u);
    const window = pty.spawn(process.execPath, [entrypoint, "attach"], {
        cols: 90,
        rows: 25,
        env: { ...process.env, CLAYTON_STATE_DIRECTORY: shared.stateDirectory },
    });
    let screen = "";
    window.onData((data) => {
        screen += data;
    });
    const exited = new Promise<number>((resolve) => window.onExit(({ exitCode }) => resolve(exitCode)));
    const waitForWindow = async (pattern: RegExp) => {
        for (let waited = 0; !pattern.test(screen); waited += 50) {
            if (waited > 15_000) {
                throw new Error(`The attached window never showed ${pattern}:\n${JSON.stringify(screen)}`);
            }
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
    };

    // The window starts from the current screen, then follows and types into the same terminal.
    await waitForWindow(/remote-8/u);
    window.write(`${testShell.printSum("local", 5, 5)}\r`);
    await viewer.waitForScreen(/local-10/u);
    window.write("\u001d");

    expect(await exited).toBe(0);
    await waitForWindow(/keeps running in the background/u);
    expect(viewer.size()).toEqual({ cols: 90, rows: 25 });
    viewer.connection.sendInput(`${testShell.printSum("later", 6, 6)}\r`);
    await viewer.waitForScreen(/later-12/u);
});

test("Given no shared terminal, When the owner runs clayton status, attach or logs, Then each says so", async () => {
    await using state = await temporaryStateDirectory();

    expect((await runClayton(["status", "--json"], state.path)).stdout.trim()).toBe('{"kind":"stopped"}');
    expect((await runClayton(["logs"], state.path)).stdout).toMatch(/not written a log/u);
    expect((await runClayton(["attach"], state.path)).stderr).toMatch(/interactive terminal/u);
});
