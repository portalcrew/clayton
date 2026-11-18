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

test("Given a host with no terminals, When I open installed shells, Then they run independently and a shared link opens only its terminal", async ({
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
        const computer = new URL(link.pathname, link.origin);
        await page.goto(link.href);
        await expect(page.getByText("No terminals yet.")).toBeVisible();
        const showList = async () => {
            if (isMobile) {
                await page.getByRole("button", { name: "Terminals", exact: true }).click();
            }
        };
        for (const profile of profiles) {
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
        await expect(page.getByTestId("terminal-surface")).toContainText(first.result);
        await expect(page.getByTestId("terminal-surface")).not.toContainText(second.result);
        await page.getByRole("button", { name: "Share", exact: true }).click();
        const shared = await page.getByRole("textbox", { name: "Sharing link" }).inputValue();

        const viewer = await guest.newPage();
        await viewer.goto(shared);
        await expect(viewer.getByTestId("terminal-surface")).toContainText(first.result);
        await expect(viewer.getByText("Shared terminal", { exact: true })).toBeVisible();
        await expect(viewer.getByRole("button", { name: "New terminal" })).toHaveCount(0);
        await expect(viewer.getByRole("link", { name: "Your terminals" })).toHaveCount(0);
        await viewer.goto(computer.href);
        await expect(viewer.getByText("Open a new computer link from Clayton on the host.")).toBeVisible();

        await page.keyboard.press("Escape");
        await showList();
        await page.getByRole("button", { name: `Close ${first.label}` }).click();
        await page.getByRole("dialog").getByRole("button", { name: "Close terminal", exact: true }).click();
        await showList();
        await expect(select(first.label)).toHaveCount(0);
        await select(second.label).click();
        await expect(page.getByTestId("terminal-surface")).toContainText(second.result);
    } finally {
        await guest.close();
        await runClayton(["stop"], state.path);
        await relay.close();
    }
});

async function sendCommand(page: Page, input: string, prompt: RegExp) {
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
    const terminal = page.getByTestId("terminal-surface");
    await expect(terminal).toContainText(prompt);
    await terminal.click();
    await page.keyboard.type(input);
    await page.keyboard.press("Enter");
}
