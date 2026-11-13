import { type LocalRelay, startLocalRelay, startSharedTerminal, testShell } from "@clayton/test-support";
import { expect, test } from "@playwright/test";

let relay: LocalRelay;

test.beforeAll(async () => {
    relay = await startLocalRelay({ built: true });
});

test.afterAll(async () => {
    await relay.close();
});

test("Given a shared shell, When a person opens the link in a browser and types a command, Then they see its output", async ({
    page,
}) => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        await page.goto(shared.link.href);

        await expect(page.getByText("Live", { exact: true })).toBeVisible();
        await expect(page).toHaveURL(/\/terminal\/[^#]+$/u);
        await page.getByTestId("terminal-surface").click();
        await page.keyboard.type(testShell.printSum("browser", 35, 7));
        await page.keyboard.press("Enter");

        await expect(page.getByTestId("terminal-surface")).toContainText("browser-42");
        // The terminal follows this screen, so it fits without scrolling in either direction.
        await expect
            .poll(() =>
                page.getByTestId("terminal-surface").evaluate((surface) => ({
                    horizontal: surface.scrollWidth > surface.clientWidth,
                    vertical: surface.scrollHeight > surface.clientHeight,
                })),
            )
            .toEqual({ horizontal: false, vertical: false });
    } finally {
        await shared.stop();
    }
});
