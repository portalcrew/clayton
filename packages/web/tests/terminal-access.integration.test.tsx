import { createClaytonApi, generateIdentifier, parseSharingGrant } from "@clayton/client";
import { type LocalRelay, startLocalRelay, startSharedTerminal } from "@clayton/test-support";
import { cleanup, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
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
});

test("Given a sharing link another device already used, When it is opened, Then the page says the link no longer works", async () => {
    const shared = await startSharedTerminal(relay.origin, ["sh"]);
    try {
        const grant = parseSharingGrant(shared.link.hash);
        const computerId = decodeURIComponent(shared.link.pathname.split("/").at(-1) ?? "");
        visit(relay.origin);
        await createClaytonApi(relay.origin, (request) => fetch(request)).joinDevice(
            computerId,
            grant?.ticket ?? "",
            AbortSignal.timeout(10_000),
        );

        renderApplication(shared.link.href);

        expect(await screen.findByRole("heading", { name: "This sharing link no longer works" })).toBeTruthy();
        expect(window.location.hash).toBe("");
    } finally {
        await shared.stop();
    }
});

test("Given a browser without access, When it opens a terminal address, Then the page asks for a sharing link", async () => {
    renderApplication(`${relay.origin}/terminal/${generateIdentifier()}`);

    expect(await screen.findByRole("heading", { name: "This browser has no access to this terminal" })).toBeTruthy();
});

test("Given an unknown address, When it is opened, Then the page says it was not found", async () => {
    renderApplication(`${relay.origin}/nowhere`);

    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
});
