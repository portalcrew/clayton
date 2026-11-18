import { runClayton, startLocalRelay, temporaryStateDirectory } from "@clayton/test-support";
import { expect, type Page, test } from "@playwright/test";

const powershellVersion = "Write-Output ('windows-ps-' + $PSVersionTable.PSVersion.Major)";
const wslDistribution = process.env["CLAYTON_E2E_WSL_PROFILE"];
const profiles =
    process.platform === "win32"
        ? [
              {
                  label: "Command Prompt",
                  prompt: /[A-Z]:[^>]+>/u,
                  input: "echo native-%OS%",
                  result: "native-Windows_NT",
              },
              {
                  label: "Windows PowerShell 5.1",
                  prompt: /PS [A-Z]:[^>]+>/u,
                  input: powershellVersion,
                  result: "windows-ps-5",
              },
              { label: "PowerShell 7", prompt: /PS [A-Z]:[^>]+>/u, input: powershellVersion, result: "windows-ps-7" },
              { label: "Git Bash", prompt: /[$#]\s*$/u, input: "printf 'git-%s\\n' \"$OSTYPE\"", result: "git-msys" },
              ...(wslDistribution === undefined
                  ? []
                  : [
                        {
                            label: `WSL · ${wslDistribution}`,
                            prompt: /[$#]\s*$/u,
                            input: "printf 'wsl-%s\\n' \"$(uname -s)\"",
                            result: "wsl-Linux",
                        },
                    ]),
          ]
        : [
              { label: "Bash", prompt: /[$#]\s*$/u, input: "printf 'first-%s\\n' \"$((7 + 8))\"", result: "first-15" },
              { label: "sh", prompt: /[$#]\s*$/u, input: "printf 'second-%s\\n' \"$((17 + 8))\"", result: "second-25" },
          ];

test("Given a host with no terminals, When I open installed shells, Then they run independently and a computer invitation opens the same workspace", async ({
    page,
    browser,
    isMobile,
}) => {
    const relay = await startLocalRelay({ built: true });
    await using state = await temporaryStateDirectory();
    const guest = await browser.newContext();
    try {
        const started = await runClayton(["start", "--relay", relay.origin], state.path);
        expect(started.code, started.stderr).toBe(0);
        const link = new URL(started.stdout.match(/https?:\/\/[^\s]+\/computer\/[^\s]+#[^\s]+/u)?.[0] ?? "");
        await page.goto(link.href);
        await expect(page.getByText("No terminals yet.")).toBeVisible();
        const firstPane = page.getByRole("region", { name: "First pane" });
        const divider = page.getByRole("separator", { name: "Resize workspace panes" });
        const original = await firstPane.boundingBox();
        const handle = await divider.boundingBox();
        if (original === null || handle === null) {
            throw new Error("Expected a visible split workspace");
        }
        await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
        await page.mouse.down();
        await page.mouse.move(
            handle.x + handle.width / 2 + (isMobile ? 0 : 85),
            handle.y + handle.height / 2 + (isMobile ? 65 : 0),
        );
        await page.mouse.up();
        const resized = await firstPane.boundingBox();
        expect(isMobile ? resized?.height : resized?.width).toBeGreaterThan(
            isMobile ? original.height : original.width,
        );
        await divider.press(isMobile ? "ArrowUp" : "ArrowLeft");
        const keyboardResized = await firstPane.boundingBox();
        expect(isMobile ? keyboardResized?.height : keyboardResized?.width).toBeLessThan(
            isMobile ? (resized?.height ?? 0) : (resized?.width ?? 0),
        );
        await divider.press("Enter");
        const showList = async () => {
            if (isMobile) {
                await page.getByRole("button", { name: "Terminals", exact: true }).click();
            }
        };
        for (const [index, profile] of profiles.entries()) {
            await showList();
            await page.getByRole("button", { name: "New terminal" }).click();
            await page
                .getByRole("dialog", { name: "New terminal" })
                .getByRole("button", { name: profile.label, exact: true })
                .click();
            if (isMobile) {
                await expect(page.getByText(profile.label, { exact: true }).filter({ visible: true })).toBeVisible();
            } else {
                await expect(
                    page.getByRole("button", { name: profile.label, exact: true, pressed: true }),
                ).toBeVisible();
            }
            await sendCommand(page, remember(profile.label, index + 1), profile.prompt);
            await sendCommand(page, profile.input, profile.prompt);
            await expect(page.getByTestId("terminal-surface")).toContainText(profile.result);
        }

        const [first, second] = profiles;
        if (first === undefined || second === undefined) {
            throw new Error("Expected two shell profiles");
        }
        await page.goto(relay.origin);
        await expect(page).toHaveURL(/\/computer\/[^#]+$/u);
        await showList();
        const select = (label: string) =>
            page.getByRole("navigation", { name: "Terminals" }).getByRole("button", { name: label, exact: true });
        await select(first.label).click();
        await expectRemembered(page, first, 1);
        await page.getByRole("button", { name: "Share computer", exact: true }).click();
        const shared = await page.getByRole("textbox", { name: "Sharing link" }).inputValue();
        expect(new URL(shared).pathname).toBe(link.pathname);

        const recipient = await guest.newPage();
        await recipient.goto(shared);
        if (isMobile) {
            await recipient.getByRole("button", { name: "Terminals", exact: true }).click();
        }
        await expect(recipient.getByRole("button", { name: "New terminal", exact: true })).toBeVisible();
        await recipient
            .getByRole("navigation", { name: "Terminals" })
            .getByRole("button", { name: first.label, exact: true })
            .click();
        await expectRemembered(recipient, first, 1);

        await page.keyboard.press("Escape");
        await showList();
        await page.getByRole("button", { name: `Close ${first.label}` }).click();
        await page.getByRole("dialog").getByRole("button", { name: "Close terminal", exact: true }).click();
        await showList();
        await expect(select(first.label)).toHaveCount(0);
        await select(second.label).click();
        await expectRemembered(page, second, 2);
    } finally {
        await guest.close();
        await runClayton(["stop"], state.path);
        await relay.close();
    }
});

function remember(label: string, value: number): string {
    if (label === "Command Prompt") {
        return `set CLAYTON_TEST_MARKER=${value}`;
    }
    return (label.includes("PowerShell") ? "$env:CLAYTON_TEST_MARKER=" : "CLAYTON_TEST_MARKER=") + value;
}

async function expectRemembered(page: Page, profile: (typeof profiles)[number], value: number) {
    const command =
        profile.label === "Command Prompt"
            ? "echo remembered-%CLAYTON_TEST_MARKER%"
            : profile.label.includes("PowerShell")
              ? "Write-Output ('remembered-' + $env:CLAYTON_TEST_MARKER)"
              : "printf 'remembered-%s\\n' \"$CLAYTON_TEST_MARKER\"";
    await sendCommand(page, command, profile.prompt);
    await expect(page.getByTestId("terminal-surface")).toContainText(`remembered-${value}`);
}

async function sendCommand(page: Page, input: string, prompt: RegExp) {
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
    const terminal = page.getByTestId("terminal-surface");
    await expect(terminal).toContainText(prompt);
    await terminal.click();
    await page.keyboard.type(input);
    await page.keyboard.press("Enter");
}
