import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createClaytonApi } from "@clayton/client";
import {
    computerIdFromLink,
    type LocalRelay,
    type StateDirectory,
    startLocalRelay,
    startSharedTerminal,
    temporaryStateDirectory,
    testShell,
} from "@clayton/test-support";
import { afterAll, beforeAll, expect, test } from "vitest";
import type * as Helper from "../src/index.ts";

let relay: LocalRelay;
let helperDirectory: StateDirectory;
let helper: typeof Helper;

/** Saves the helper exactly as an agent would: the fenced script from the guide the relay serves. */
beforeAll(async () => {
    relay = await startLocalRelay();
    const guide = await (await fetch(`${relay.origin}/doc/agent.md`)).text();
    const script = /```js clayton-agent\n(.*?)\n```/su.exec(guide)?.[1];
    if (script === undefined) {
        throw new Error("The guide has no clayton-agent script");
    }
    helperDirectory = await temporaryStateDirectory();
    const file = join(helperDirectory.path, "clayton-agent.mjs");
    await writeFile(file, script, { mode: 0o600 });
    helper = await import(pathToFileURL(file).href);
});

afterAll(async () => {
    await relay.close();
    await helperDirectory[Symbol.asyncDispose]();
});

test("Given a terminal shared with an AI agent, When the agent joins and runs a command, Then it reads the output from the screen", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        const access = await helper.joinTerminal({ link: shared.link.href, label: "Test agent · Linux" });

        const result = await helper.interact({
            access,
            text: testShell.printSum("agent", 30, 12),
            keys: ["enter"],
            waitFor: { text: "agent-42" },
        });

        expect(result.waited).toBe("text-appeared");
        expect(result.screen.lines.some((line) => line.includes("agent-42"))).toBe(true);
        expect(result.exitCode).toBeNull();
        const devices = await createClaytonApi(relay.origin, fetch).listDevices(
            computerIdFromLink(shared.link),
            access.deviceCredential,
            AbortSignal.timeout(10_000),
        );
        expect(devices).toEqual([expect.objectContaining({ label: "Test agent · Linux", current: true })]);
    } finally {
        await shared.stop();
    }
});

test("Given an agent that typed a command, When it later reads the screen in a new call, Then it sees the earlier output at the terminal's own size", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        const access = await helper.joinTerminal({ link: shared.link.href });
        await helper.interact({ access, text: testShell.printSum("earlier", 4, 5), keys: ["enter"] });

        const { screen, waited } = await helper.interact({ access });

        expect(waited).toBe("not-waited");
        expect(screen.lines.join("\n")).toContain("earlier-9");
        // The share runs without a local terminal at its default size; the agent asked for none of its own.
        expect({ cols: screen.cols, rows: screen.rows }).toEqual({ cols: 100, rows: 30 });
    } finally {
        await shared.stop();
    }
});

test("Given an agent with access, When it leaves, Then it can no longer use the terminal", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        const access = await helper.joinTerminal({ link: shared.link.href });

        await helper.leaveTerminal({ access });

        await expect(helper.interact({ access })).rejects.toMatchObject({ code: "access_ended" });
    } finally {
        await shared.stop();
    }
});

test("Given an agent whose terminal is no longer shared, When it reads the screen, Then it waits out its timeout and reports the terminal offline", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    const access = await helper.joinTerminal({ link: shared.link.href });
    await shared.stop();

    await expect(helper.interact({ access, timeoutMilliseconds: 500 })).rejects.toMatchObject({ code: "host_offline" });
});

test("Given a sharing link someone already used, When an agent joins with it, Then it is told to ask for a new link", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        await helper.joinTerminal({ link: shared.link.href });

        await expect(helper.joinTerminal({ link: shared.link.href })).rejects.toMatchObject({
            code: "sharing_link_invalid",
        });
    } finally {
        await shared.stop();
    }
});

test("Given a link to an origin without https, When an agent joins with it, Then the helper refuses before contacting it", async () => {
    await expect(
        helper.joinTerminal({ link: "http://clayton.example/terminal/AAAAAAAAAAAAAAAAAAAAAA#ticket=x&key=y" }),
    ).rejects.toMatchObject({ code: "invalid_link" });
});
