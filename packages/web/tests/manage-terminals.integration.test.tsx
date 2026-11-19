import {
    runClayton,
    startLocalRelay,
    startSharedTerminal,
    temporaryStateDirectory,
    testShell,
} from "@clayton/test-support";
import { cleanup, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderApplication } from "./infra/test-app.tsx";

test("Given a new Clayton host, When its owner opens two shells, Then both can be selected and a remembered owner can return from an old link", async () => {
    const relay = await startLocalRelay();
    await using directory = await temporaryStateDirectory();
    try {
        const started = await runClayton(["start", "--relay", relay.origin], directory.path);
        expect(started.code).toBe(0);
        const manager = new URL(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        const { user } = renderApplication(manager.href);
        await screen.findByText("No terminals yet.");
        const firstPane = within(screen.getByRole("region", { name: "First pane" }));
        const secondPane = within(screen.getByRole("region", { name: "Second pane" }));
        const files = within(secondPane.getByRole("region", { name: "Files" }));
        expect(await files.findByLabelText("Upload files")).toBeTruthy();
        await user.click(screen.getByRole("button", { name: "New terminal" }));
        const profiles = screen.getByRole("dialog", { name: "New terminal" });
        const shell =
            process.platform === "linux"
                ? await within(profiles).findByRole("button", { name: "Dash" })
                : await within(profiles).findByRole("button", {
                      name: process.platform === "win32" ? "Command Prompt" : "Bash",
                  });
        if (shell === undefined || shell.textContent === null) {
            throw new Error("Expected an installed shell profile");
        }
        const label = shell.textContent;
        await user.click(shell);
        const inputBar = await firstPane.findByRole("toolbar", { name: "Terminal keys" });
        expect(within(inputBar).getByRole("button", { name: "Compose" })).toBeTruthy();
        expect(firstPane.queryByText("Live")).toBeNull();
        await user.click(within(inputBar).getByRole("button", { name: "Compose" }));
        expect(firstPane.getByRole("button", { name: "Compose", pressed: true })).toBeTruthy();
        await user.click(within(inputBar).getByRole("button", { name: "Compose" }));
        const logs = await runClayton(["logs"], directory.path);
        expect(logs.code).toBe(0);
        expect(logs.stdout).toMatch(/Executable probe completed: [1-9]\d* of [1-9]\d* candidates found in \d+ ms\./u);
        expect(logs.stdout).toMatch(/Terminal launch completed in \d+ ms\./u);
        const firstMode = firstPane.getByRole("combobox", { name: "First pane" });
        const secondMode = secondPane.getByRole("combobox", { name: "Second pane" });
        for (const name of ["New terminal", "Devices", "Files"]) {
            expect(firstPane.queryByRole("button", { name })).toBeNull();
        }

        const renameButton = firstPane.getByRole("button", { name: "Rename terminal" });
        expect(firstMode.nextElementSibling).toBe(renameButton);
        await user.click(renameButton);
        const rename = screen.getByRole("dialog", { name: "Rename terminal" });
        const name = within(rename).getByRole("textbox", { name: "Terminal name" });
        await user.clear(name);
        await user.type(name, "Build logs");
        await user.click(within(rename).getByRole("button", { name: "Save name" }));
        expect(within(firstMode).getByRole("option", { name: "Build logs", selected: true })).toBeTruthy();

        await user.selectOptions(firstMode, "terminals");
        await user.click(firstPane.getByRole("button", { name: "New terminal" }));
        await user.click(
            await within(screen.getByRole("dialog", { name: "New terminal" })).findByRole("button", { name: label }),
        );
        const other = `${label} (2)`;
        await firstPane.findByRole("toolbar", { name: "Terminal keys" });
        expect(within(firstMode).getByRole("option", { name: other, selected: true })).toBeTruthy();
        await user.selectOptions(firstMode, "agents");
        expect(within(firstMode).queryByRole("group")).toBeNull();
        await user.selectOptions(firstMode, within(firstMode).getByRole("option", { name: "Build logs" }));
        await firstPane.findByRole("toolbar", { name: "Terminal keys" });
        expect(secondPane.getByRole("region", { name: "Files" })).toBeTruthy();

        await user.selectOptions(secondMode, within(secondMode).getByRole("option", { name: other }));
        await secondPane.findByRole("toolbar", { name: "Terminal keys" });
        expect(within(firstMode).getByRole("option", { name: "Build logs", selected: true })).toBeTruthy();
        expect(within(secondMode).getByRole("option", { name: other, selected: true })).toBeTruthy();
        await user.selectOptions(secondMode, "agents");
        expect(secondPane.getByRole("region", { name: "Agent histories" })).toBeTruthy();
        await user.selectOptions(secondMode, "files");
        expect(await secondPane.findByRole("region", { name: "Files" })).toBeTruthy();
        expect(firstPane.getByRole("toolbar", { name: "Terminal keys" })).toBeTruthy();

        await using legacy = await startSharedTerminal(relay.origin, testShell.command);
        cleanup();
        const owner = renderApplication(legacy.link.href);
        const back = await screen.findByRole("link", { name: "Your terminals" });
        expect(screen.queryByRole("button", { name: "Share computer" })).toBeNull();
        await owner.user.click(back);
        await screen.findByRole("navigation", { name: "Terminals" });
        expect(await screen.findByRole("button", { name: "Build logs" })).toBeTruthy();
    } finally {
        cleanup();
        window.localStorage.clear();
        await runClayton(["stop"], directory.path);
        await relay.close();
    }
}, 30_000);
