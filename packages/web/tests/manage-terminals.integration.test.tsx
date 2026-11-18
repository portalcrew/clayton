import { createClaytonApi, parseSharingGrant } from "@clayton/client";
import { runClayton, startLocalRelay, temporaryStateDirectory } from "@clayton/test-support";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderApplication } from "./infra/test-app.tsx";

test("Given a new Clayton host, When its owner opens two shells, Then both can be selected and a terminal grant cannot manage the host", async () => {
    const relay = await startLocalRelay();
    await using directory = await temporaryStateDirectory();
    try {
        const started = await runClayton(["start", "--relay", relay.origin], directory.path);
        expect(started.code).toBe(0);
        const manager = new URL(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        const { user } = renderApplication(manager.href);
        await screen.findByText("No terminals yet.");
        await user.click(screen.getByRole("button", { name: "New terminal" }));
        const profiles = screen.getByRole("dialog", { name: "New terminal" });
        const shell = within(profiles)
            .getAllByRole("button")
            .find((button) => (button.textContent?.trim().length ?? 0) > 0);
        if (shell === undefined || shell.textContent === null) {
            throw new Error("Expected an installed shell profile");
        }
        const label = shell.textContent;
        await user.click(shell);
        await screen.findByRole("button", { name: "Share" });
        await user.click(screen.getByRole("button", { name: "New terminal" }));
        await user.click(
            within(screen.getByRole("dialog", { name: "New terminal" })).getByRole("button", { name: label }),
        );
        const second = await screen.findByRole("button", { name: `${label} (2)` });
        await waitFor(() => expect(second.getAttribute("aria-pressed")).toBe("true"));
        await user.click(await screen.findByRole("button", { name: "Share" }));
        const secondLink = await screen.findByRole("textbox", { name: "Sharing link" });
        const siblingLink = new URL(secondLink.getAttribute("value") ?? "");
        const sibling = siblingLink.pathname.split("/").at(-1) ?? "";
        await user.keyboard("{Escape}");

        const first = screen.getByRole("button", { name: label });
        await user.click(first);
        await waitFor(() => expect(first.getAttribute("aria-pressed")).toBe("true"));
        await user.click(await screen.findByRole("button", { name: "Share" }));
        const field = await screen.findByRole("textbox", { name: "Sharing link" });
        const link = new URL(field.getAttribute("value") ?? "");
        const grant = parseSharingGrant(link.hash);
        const api = createClaytonApi(relay.origin, fetch);
        const signal = AbortSignal.timeout(5000);
        const device = await api.joinDevice(
            link.pathname.split("/").at(-1) ?? "",
            { ticket: grant?.ticket ?? "", label: "Guest" },
            signal,
        );
        await expect(
            api.createConnectionTicket(manager.pathname.split("/").at(-1) ?? "", device.deviceCredential, signal),
        ).rejects.toMatchObject({ code: "unauthorized" });
        await expect(api.createConnectionTicket(sibling, device.deviceCredential, signal)).rejects.toMatchObject({
            code: "unauthorized",
        });
        cleanup();
        const owner = renderApplication(siblingLink.href);
        const back = await screen.findByRole("link", { name: "Your terminals" });
        await owner.user.click(back);
        await screen.findByRole("navigation", { name: "Terminals" });
        expect(await screen.findByRole("button", { name: `${label} (2)` })).toBeTruthy();
    } finally {
        cleanup();
        window.localStorage.clear();
        await runClayton(["stop"], directory.path);
        await relay.close();
    }
}, 30_000);
