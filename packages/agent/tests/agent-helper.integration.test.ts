import { createHash } from "node:crypto";
import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createClaytonApi } from "@clayton/client";
import {
    computerIdFromLink,
    type LocalRelay,
    redrawingTuiCommand,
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

/**
 * Gets the helper exactly as the guide tells an agent to: download it from the address the guide gives, relative to
 * the guide, and check its SHA-256 before using it.
 */
beforeAll(async () => {
    relay = await startLocalRelay();
    const guideUrl = new URL("/doc/agent.md", relay.origin);
    const guide = await (await fetch(guideUrl)).text();
    const download = /\[`clayton-agent\.mjs`\]\((\.\/[^)]+)\)/u.exec(guide)?.[1];
    const checksum = /SHA-256 `([0-9a-f]{64})`/u.exec(guide)?.[1];
    if (download === undefined || checksum === undefined) {
        throw new Error("The guide names no helper download and checksum");
    }
    const script = new Uint8Array(await (await fetch(new URL(download, guideUrl))).arrayBuffer());
    expect(createHash("sha256").update(script).digest("hex")).toBe(checksum);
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
        expect(result.screen.lines.every((line) => line === line.trimEnd())).toBe(true);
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

test("Given an agent that saved its access, When a later process loads it, Then that process can use the terminal", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        const accessFile = join(helperDirectory.path, "access", "terminal.json");
        await helper.saveAccess(accessFile, await helper.joinTerminal({ link: shared.link.href }));

        const access = await helper.loadAccess(accessFile);
        const result = await helper.interact({
            access,
            text: testShell.printSum("loaded", 6, 7),
            keys: ["enter"],
            waitFor: { text: "loaded-13" },
        });

        expect(result.waited).toBe("text-appeared");
        if (process.platform !== "win32") {
            expect((await stat(accessFile)).mode & 0o077).toBe(0);
        }
    } finally {
        await shared.stop();
    }
});

test("Given a command whose done marker the typed line does not contain, When the agent waits for the marker, Then it returns after the command's own output", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        const access = await helper.joinTerminal({ link: shared.link.href });

        // The guide's pattern: the shell joins the marker, so the echoed command line cannot match it.
        const result = await helper.interact({
            access,
            text: `${testShell.printSum("work", 20, 1)}; ${testShell.printSum("CLAYTON_DONE", 0, 0)}`,
            keys: ["enter"],
            waitFor: { text: "CLAYTON_DONE-0" },
        });

        const screen = result.screen.lines.join("\n");
        expect(result.waited).toBe("text-appeared");
        expect(screen.indexOf("work-21")).toBeLessThan(screen.lastIndexOf("CLAYTON_DONE-0"));
    } finally {
        await shared.stop();
    }
});

test("Given an agent that already left, When it leaves again, Then leaving succeeds", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        const access = await helper.joinTerminal({ link: shared.link.href });
        await helper.leaveTerminal({ access });

        await expect(helper.leaveTerminal({ access })).resolves.toBeUndefined();
    } finally {
        await shared.stop();
    }
});

test("Given a program that never stops redrawing, When an agent reads the screen, Then it gets the current frame at once", async () => {
    const shared = await startSharedTerminal(relay.origin, redrawingTuiCommand);
    try {
        const access = await helper.joinTerminal({ link: shared.link.href });

        const result = await helper.interact({ access });

        expect(result.waited).toBe("not-waited");
        expect(result.screen.lines[0]).toMatch(/^Redrawing TUI . frame \d+$/u);
    } finally {
        await shared.stop();
    }
});

test("Given a program that never stops redrawing, When an agent presses a key and waits for its effect, Then the text appears", async () => {
    const shared = await startSharedTerminal(relay.origin, redrawingTuiCommand);
    try {
        const access = await helper.joinTerminal({ link: shared.link.href });

        const result = await helper.interact({ access, text: "a", waitFor: { text: "Last key: a" } });

        expect(result.waited).toBe("text-appeared");
        expect(result.screen.lines).toContain("Last key: a");
    } finally {
        await shared.stop();
    }
});

test("Given a program that never stops redrawing, When an agent presses a key without saying what to wait for, Then it is told the output keeps changing instead of waiting out the timeout", async () => {
    const shared = await startSharedTerminal(relay.origin, redrawingTuiCommand);
    try {
        const access = await helper.joinTerminal({ link: shared.link.href });

        const result = await helper.interact({ access, keys: ["down"] });

        expect(result.waited).toBe("output-continuing");
        expect(result.screen.lines).toContain("Last key: \\u001b[B");
    } finally {
        await shared.stop();
    }
});

test("Given a program that never stops redrawing, When an agent quits it and waits for the exit, Then the call returns with the exit code", async () => {
    const shared = await startSharedTerminal(relay.origin, redrawingTuiCommand);
    try {
        const access = await helper.joinTerminal({ link: shared.link.href });

        const result = await helper.interact({ access, text: "q", waitFor: { exit: true } });

        expect(result.waited).toBe("program-exited");
        expect(result.exitCode).toBe(0);
    } finally {
        await shared.stop();
    }
});

test("Given a marker still on screen from an earlier command, When the agent waits for the same marker from a new command, Then it waits for the new one", async () => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        const access = await helper.joinTerminal({ link: shared.link.href });
        await helper.interact({
            access,
            text: testShell.printSum("again", 1, 1),
            keys: ["enter"],
            waitFor: { text: "again-2" },
        });

        const result = await helper.interact({
            access,
            // The shell echoes the command line at once and prints its results a second later.
            text: `${testShell.pause}; ${testShell.printSum("between", 1, 2)}; ${testShell.printSum("again", 1, 1)}`,
            keys: ["enter"],
            waitFor: { text: "again-2" },
        });

        const screen = result.screen.lines.join("\n");
        expect(result.waited).toBe("text-appeared");
        expect(screen.indexOf("between-3")).toBeGreaterThan(screen.indexOf("again-2"));
        expect(screen.lastIndexOf("again-2")).toBeGreaterThan(screen.indexOf("between-3"));
    } finally {
        await shared.stop();
    }
});

test("Given a program that never stops redrawing, When an agent presses a key without waiting, Then the call returns at once and a later read shows the effect", async () => {
    const shared = await startSharedTerminal(relay.origin, redrawingTuiCommand);
    try {
        const access = await helper.joinTerminal({ link: shared.link.href });

        const pressed = await helper.interact({ access, text: "b", waitFor: "nothing" });
        const after = await helper.interact({ access, waitFor: { text: "Last key: b" } });

        expect(pressed.waited).toBe("not-waited");
        expect(after.waited).toBe("text-appeared");
    } finally {
        await shared.stop();
    }
});
