import { createClaytonApi, generateEncryptionSecret } from "@clayton/client";
import { type LocalRelay, startLocalRelay } from "@clayton/test-support";
import { cleanup, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { renderApplication, visit } from "./infra/test-app.tsx";

let relay: LocalRelay;
beforeAll(async () => {
    relay = await startLocalRelay();
});
afterAll(async () => {
    await relay.close();
});
afterEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.useRealTimers();
});

test("Given a new browser, When the person copies setup, Then the prompt sends their agent to this origin's instructions", async () => {
    const app = renderApplication(relay.origin);
    await app.user.click(await screen.findByRole("button", { name: "Copy setup prompt" }));
    expect(await screen.findByRole("status")).toHaveProperty(
        "textContent",
        "Paste into your agent, then open the link it returns.",
    );
    const prompt = await window.navigator.clipboard.readText();
    expect(prompt).toContain(`${relay.origin}/doc/setup.md`);
    expect(prompt).toContain("complete the Clayton setup");
    expect(prompt).toContain("npx @portalcrew/clayton@latest");
    expect(screen.queryByText(/clayton share --relay/u)).toBeNull();
    await app.user.click(screen.getByText("Review what setup does"));
    expect(screen.getByRole("link", { name: "Read setup.md" }).getAttribute("href")).toBe(
        `${relay.origin}/doc/setup.md`,
    );
    expect(screen.getByText("npx @portalcrew/clayton@latest")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Agent setup prompt" })).toHaveProperty("value", prompt);
});

async function rememberTerminal(expired = false): Promise<string> {
    visit(relay.origin);
    const api = createClaytonApi(relay.origin, fetch);
    const signal = AbortSignal.timeout(10000);
    const computer = await api.createComputer(signal);
    const link = await api.createSharingLink(computer.computerId, computer.computerCredential, { term: "1h" }, signal);
    const device = await api.joinDevice(computer.computerId, { ticket: link.ticket }, signal);
    // This is the existing browser format: older browsers have no last-terminal preference.
    window.localStorage.setItem(
        `clayton:device-access:v1:${computer.computerId}`,
        JSON.stringify({
            deviceCredential: device.deviceCredential,
            encryptionSecret: generateEncryptionSecret(),
            accessExpiresAt: expired ? 0 : device.accessExpiresAt,
        }),
    );
    return computer.computerId;
}

test("Given an existing browser credential, When the person returns home, Then their terminal opens without setup", async () => {
    const computerId = await rememberTerminal();
    renderApplication(relay.origin);
    expect(await screen.findByRole("heading", { name: "The terminal is not shared right now" })).toBeTruthy();
    expect(window.location.pathname).toBe(`/terminal/${computerId}`);
    expect(screen.queryByRole("button", { name: "Copy setup prompt" })).toBeNull();
});

test("Given remembered access, When the person chooses to connect another computer, Then setup offers a way back", async () => {
    const computerId = await rememberTerminal();
    const app = renderApplication(relay.origin);
    expect(screen.queryByRole("link", { name: "Connect another computer" })).toBeNull();
    await app.user.click(await screen.findByRole("button", { name: /Switch computer/u }));
    await app.user.click(screen.getByRole("menuitem", { name: "Connect another computer" }));
    expect(await screen.findByRole("button", { name: "Copy setup prompt" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to your terminal" }).getAttribute("href")).toBe(
        `/terminal/${computerId}`,
    );
});

test("Given expired or malformed browser credentials, When the person returns home, Then setup is shown safely", async () => {
    await rememberTerminal(true);
    window.localStorage.setItem("clayton:device-access:v1:not-a-computer", "{bad-json");
    window.localStorage.setItem("clayton:last-terminal:v1", "https://outside.invalid/");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-16T00:00:00Z"));
    renderApplication(relay.origin);
    expect(await screen.findByRole("button", { name: "Copy setup prompt" })).toBeTruthy();
    expect(window.location.pathname).toBe("/");
});

/** The clipboard's permission is external browser state, reached through the production clipboard port. */
class PermissionClipboard {
    permission: "granted" | "denied" = "denied";
    text = "";
    readonly writeText = async (text: string): Promise<void> => {
        if (this.permission === "denied") {
            throw new DOMException("Clipboard permission denied", "NotAllowedError");
        }
        this.text = text;
    };
}

test("Given clipboard permission is denied, When setup is copied, Then a selectable prompt remains available", async () => {
    const app = renderApplication(relay.origin, { clipboard: new PermissionClipboard() });
    await app.user.click(await screen.findByRole("button", { name: "Copy setup prompt" }));
    expect(
        await screen.findByText("Copy was unavailable. Select the setup prompt below and paste it into your agent."),
    ).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Agent setup prompt" })).toHaveProperty("readOnly", true);
    expect(screen.getByRole("textbox", { name: "Agent setup prompt" })).toHaveProperty(
        "value",
        expect.stringContaining(`${relay.origin}/doc/setup.md`),
    );
});

test("Given two remembered computers, When one is named and another is opened, Then the computer menu keeps both identities separate", async () => {
    const first = await rememberTerminal();
    const second = await rememberTerminal();
    const app = renderApplication(`${relay.origin}/terminal/${first}`);
    await app.user.click(await screen.findByRole("button", { name: /Switch computer/u }));
    await app.user.click(screen.getByRole("menuitem", { name: "Rename this computer" }));
    await app.user.clear(screen.getByRole("textbox", { name: "Computer name" }));
    await app.user.type(screen.getByRole("textbox", { name: "Computer name" }), "Work PC");
    await app.user.click(screen.getByRole("button", { name: "Save name" }));
    await app.user.click(await screen.findByRole("button", { name: "Switch computer, Work PC" }));
    await app.user.click(screen.getByRole("menuitem", { name: `Computer ${second.slice(0, 6)}` }));
    expect(await screen.findByRole("button", { name: `Switch computer, Computer ${second.slice(0, 6)}` })).toBeTruthy();
    await app.user.click(screen.getByRole("button", { name: /Switch computer/u }));
    await app.user.click(screen.getByRole("menuitem", { name: "Work PC" }));
    expect(await screen.findByRole("button", { name: "Switch computer, Work PC" })).toBeTruthy();
});

test("Given two remembered computers, When the first is visited while offline, Then setup returns to that computer without replacing its credential", async () => {
    const first = await rememberTerminal();
    const second = await rememberTerminal();
    window.localStorage.setItem("clayton:last-terminal:v1", second);
    const credentialBefore = window.localStorage.getItem(`clayton:device-access:v1:${first}`);
    const app = renderApplication(`${relay.origin}/terminal/${first}`);
    await screen.findByRole("heading", { name: "The terminal is not shared right now" });
    await app.user.click(screen.getByRole("button", { name: /Switch computer/u }));
    await app.user.click(screen.getByRole("menuitem", { name: "Connect another computer" }));
    const back = await screen.findByRole("link", { name: "Back to your terminal" });
    expect(back.getAttribute("href")).toBe(`/terminal/${first}`);
    expect(window.localStorage.getItem(`clayton:device-access:v1:${first}`) === credentialBefore).toBe(true);
});
