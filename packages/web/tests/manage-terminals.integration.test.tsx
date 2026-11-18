import {
    runClayton,
    startLocalRelay,
    startSharedTerminal,
    temporaryStateDirectory,
    testShell,
} from "@clayton/test-support";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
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
        await screen.findByText("Live");
        const logs = await runClayton(["logs"], directory.path);
        expect(logs.code).toBe(0);
        expect(logs.stdout).toMatch(/Executable probe completed: [1-9]\d* of [1-9]\d* candidates found in \d+ ms\./u);
        expect(logs.stdout).toMatch(/Terminal launch completed in \d+ ms\./u);
        await user.click(screen.getByRole("button", { name: "New terminal" }));
        await user.click(
            await within(screen.getByRole("dialog", { name: "New terminal" })).findByRole("button", { name: label }),
        );
        const second = await screen.findByRole("button", { name: `${label} (2)` });
        await waitFor(() => expect(second.getAttribute("aria-pressed")).toBe("true"));
        const first = screen.getByRole("button", { name: label });
        await user.click(first);
        await waitFor(() => expect(first.getAttribute("aria-pressed")).toBe("true"));

        const secondMode = secondPane.getByRole("combobox", { name: "Second pane" });
        await user.selectOptions(secondMode, "terminals");
        await user.click(secondPane.getByRole("button", { name: `${label} (2)` }));
        await secondPane.findByText("Live");
        expect(firstPane.getByRole("button", { name: label, pressed: true })).toBeTruthy();
        expect(secondPane.getByRole("button", { name: `${label} (2)`, pressed: true })).toBeTruthy();
        expect(
            within(secondMode)
                .getAllByRole("option")
                .map((option) => option.textContent),
        ).toEqual(expect.arrayContaining(["Terminals", "Files", "Codex", "Claude Code"]));
        await user.selectOptions(secondMode, "codex");
        expect(secondPane.getByRole("region", { name: "Codex history" })).toBeTruthy();
        expect(firstPane.getByText("Live")).toBeTruthy();
        await user.click(firstPane.getByRole("button", { name: "Files" }));
        expect(await secondPane.findByRole("region", { name: "Files" })).toBeTruthy();
        expect(firstPane.getByText("Live")).toBeTruthy();

        await using legacy = await startSharedTerminal(relay.origin, testShell.command);
        cleanup();
        const owner = renderApplication(legacy.link.href);
        const back = await screen.findByRole("link", { name: "Your terminals" });
        expect(screen.queryByRole("button", { name: "Share computer" })).toBeNull();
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
