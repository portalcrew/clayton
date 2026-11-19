import { runClayton, startLocalRelay, temporaryStateDirectory } from "@clayton/test-support";
import { cleanup, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderApplication } from "./infra/test-app.tsx";

test("Given a computer workspace, When its owner shares it, Then the recipient can start a second terminal", async () => {
    const relay = await startLocalRelay();
    await using directory = await temporaryStateDirectory();
    try {
        const started = await runClayton(["start", "--relay", relay.origin], directory.path);
        expect(started.code).toBe(0);
        const owner = renderApplication(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await owner.user.click(await screen.findByRole("button", { name: "Share computer" }));
        const sharing = await screen.findByRole("dialog", { name: "Share computer" });
        const invitation = await within(sharing).findByRole("textbox", { name: "Sharing link" });
        const link = new URL(invitation.getAttribute("value") ?? "");
        expect(link.pathname).toMatch(/^\/computer\//u);
        cleanup();
        window.localStorage.clear();

        const recipient = renderApplication(link.href);
        await recipient.user.click(await screen.findByRole("button", { name: "New terminal" }));
        const profiles = screen.getByRole("dialog", { name: "New terminal" });
        const label = process.platform === "win32" ? "Command Prompt" : "Bash";
        const shell = await within(profiles).findByRole("button", { name: label });
        await recipient.user.click(shell);
        await screen.findByRole("toolbar", { name: "Terminal keys" }, { timeout: 5000 });
        const paneMode = screen.getByRole("combobox", { name: "First pane" });
        await recipient.user.selectOptions(paneMode, "terminals");
        await recipient.user.click(screen.getByRole("button", { name: "New terminal" }));
        await recipient.user.click(
            await within(screen.getByRole("dialog", { name: "New terminal" })).findByRole("button", { name: label }),
        );
        expect(
            await within(paneMode).findByRole(
                "option",
                { name: [label, "(2)"].join(" "), selected: true },
                { timeout: 5000 },
            ),
        ).toBeTruthy();
    } finally {
        cleanup();
        window.localStorage.clear();
        await runClayton(["stop"], directory.path);
        await relay.close();
    }
}, 30_000);
