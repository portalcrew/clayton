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

test("Given a shared shell, When its program exits, Then the page keeps the final screen and shows the exit code", async ({
    page,
}) => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    try {
        // The relay announces that the host went away after the exit notice; wait for it so the page has handled it.
        const hostOffline = new Promise<void>((resolve) => {
            page.on("websocket", (socket) =>
                socket.on("framereceived", ({ payload }) => {
                    if (payload === JSON.stringify({ type: "host.offline" })) {
                        resolve();
                    }
                }),
            );
        });
        await page.goto(shared.link.href);
        await expect(page.getByText("Live", { exact: true })).toBeVisible();
        await page.getByTestId("terminal-surface").click();
        await page.keyboard.type(testShell.printSum("final", 3, 4));
        await page.keyboard.press("Enter");
        await expect(page.getByTestId("terminal-surface")).toContainText("final-7");

        await page.keyboard.type("exit 7");
        await page.keyboard.press("Enter");
        await shared.exited;
        await hostOffline;

        await expect(page.getByText("The program exited with code 7.")).toBeVisible();
        await expect(page.getByTestId("terminal-surface")).toContainText("final-7");
    } finally {
        await shared.stop();
    }
});

test("Given a person using a shared terminal, When they share it from the browser with another person, Then that person can use the same terminal", async ({
    page,
    browser,
}) => {
    const shared = await startSharedTerminal(relay.origin, testShell.command);
    const guest = await browser.newContext();
    try {
        await page.goto(shared.link.href);
        await expect(page.getByText("Live", { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Share" }).click();
        const link = await page.getByRole("textbox", { name: "Sharing link" }).inputValue();

        const guestPage = await guest.newPage();
        await guestPage.goto(link);
        await expect(guestPage.getByText("Live", { exact: true })).toBeVisible();
        await guestPage.getByTestId("terminal-surface").click();
        await guestPage.keyboard.type(testShell.printSum("guest", 20, 22));
        await guestPage.keyboard.press("Enter");

        await expect(guestPage.getByTestId("terminal-surface")).toContainText("guest-42");
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("terminal-surface")).toContainText("guest-42");
    } finally {
        await guest.close();
        await shared.stop();
    }
});
