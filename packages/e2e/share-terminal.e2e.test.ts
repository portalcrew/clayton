import {
    type LocalRelay,
    startLocalRelay,
    startSharedTerminal,
    statusReportingTuiCommand,
    testShell,
} from "@clayton/test-support";
import { expect, test } from "@playwright/test";

let relay: LocalRelay;

test.beforeEach(async () => {
    relay = await startLocalRelay({ built: true });
});

test.afterEach(async () => {
    await relay.close();
});

test("Given a shared shell, When a person opens the link in a browser and types a command, Then they see its output", async ({
    page,
}) => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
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
});

test("Given a shared shell, When its program exits, Then the page keeps the final screen and shows the exit code", async ({
    page,
}) => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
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
    await shared.exited();
    await hostOffline;

    await expect(page.getByText("The program exited with code 7.")).toBeVisible();
    await expect(page.getByTestId("terminal-surface")).toContainText("final-7");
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

/** The compose box is open by default on touch screens; elsewhere the header button opens it. */
async function openComposer(page: import("@playwright/test").Page) {
    const composer = page.getByRole("textbox", { name: "Message to the terminal" });
    if (!(await composer.isVisible())) {
        await page.getByRole("button", { name: "Compose" }).click();
    }
    return composer;
}

test("Given a shared shell, When a person writes a command in the compose box and presses Enter, Then the terminal runs it", async ({
    page,
}) => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    await page.goto(shared.link.href);
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
    const composer = await openComposer(page);

    await composer.fill(testShell.printSum("composed", 40, 2));
    await composer.press("Enter");

    await expect(page.getByTestId("terminal-surface")).toContainText("composed-42");
    await expect(composer).toHaveValue("");
});

test("Given a shell that accepts pasted text, When a person sends several lines with non-Latin text from the compose box, Then the shell receives them as one paste", async ({
    page,
}) => {
    await using shared = await startSharedTerminal(relay.origin, ["bash", "--norc", "--noprofile"]);
    await page.goto(shared.link.href);
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
    const composer = await openComposer(page);
    // A two-character Chinese greeting, as an input method would produce it; the repository keeps sources ASCII.
    const greeting = "\u4f60\u597d";

    await composer.fill(`echo ${greeting}-$((1 + 1))`);
    await composer.press("Shift+Enter");
    await composer.pressSequentially("echo second-$((2 + 2))");
    await composer.press("Enter");

    await expect(page.getByTestId("terminal-surface")).toContainText(`${greeting}-2`);
    await expect(page.getByTestId("terminal-surface")).toContainText("second-4");
});

test("Given a program that reports its status like Claude Code, When it asks for permission, Then the page says so and clears it once granted", async ({
    page,
}) => {
    await using shared = await startSharedTerminal(relay.origin, statusReportingTuiCommand);
    await page.goto(shared.link.href);
    const status = page.getByRole("status").filter({ hasText: /Ready|Live/u });
    await expect(status).toHaveText("Ready");
    const composer = await openComposer(page);

    await composer.fill("g");
    await page.getByRole("button", { name: "Send without Enter" }).click();

    const waiting = page.getByRole("region", { name: "The program is waiting for you" });
    await expect(waiting).toContainText("Needs permission");
    await expect(waiting).toContainText("Allow writing notes.txt?");
    await composer.fill("y");
    await page.getByRole("button", { name: "Send without Enter" }).click();
    await expect(waiting).toBeHidden();
    await expect(page.getByTestId("terminal-surface")).toContainText("Task done.");
});

test("Given a shell that does not accept pasted text, When a person sends several lines from the compose box, Then each line runs only after they confirm", async ({
    page,
}) => {
    test.skip(process.platform === "win32", "sh, without bracketed paste, is the subject");
    await using shared = await startSharedTerminal(relay.origin, ["sh"]);
    await page.goto(shared.link.href);
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
    const composer = await openComposer(page);

    await composer.fill("echo one-$((0 + 1))\necho two-$((1 + 1))");
    await composer.press("Enter");
    const confirmation = page.getByRole("region", { name: "Confirm sending lines" });
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole("button", { name: "Send 2 lines" }).click();

    await expect(page.getByTestId("terminal-surface")).toContainText("one-1");
    await expect(page.getByTestId("terminal-surface")).toContainText("two-2");
    await expect(confirmation).toBeHidden();
});

test("Given a browser that joined a terminal, When it returns home, Then it reopens the terminal and can request setup separately", async ({
    page,
}) => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    await page.goto(shared.link.href);
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
    await page.goto(relay.origin);
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(new URL(shared.link.pathname, relay.origin).href);
    await expect(page.getByRole("button", { name: "Copy setup prompt" })).toHaveCount(0);
    await page.getByRole("button", { name: /Switch computer/u }).click();
    await page.getByRole("menuitem", { name: "Connect another computer" }).click();
    await expect(page.getByRole("button", { name: "Copy setup prompt" })).toBeVisible();
    await page.getByRole("link", { name: "Back to your terminal" }).click();
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
});

test("Given a terminal at a narrow viewport, When the person names its computer and returns, Then the toolbar stays usable and remembers the name", async ({
    page,
}) => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto(shared.link.href);
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Connect another computer" })).toHaveCount(0);
    await page.getByRole("button", { name: /Switch computer/u }).click();
    await page.getByRole("menuitem", { name: "Rename this computer" }).click();
    await page.getByRole("textbox", { name: "Computer name" }).fill("My Windows computer");
    await page.getByRole("button", { name: "Save name" }).click();
    await page.reload();
    await expect(page.getByRole("button", { name: "Switch computer, My Windows computer" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Compose", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
    const toolbar = page.getByRole("banner");
    expect(await toolbar.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    const switcher = page.getByRole("button", { name: "Switch computer, My Windows computer" });
    await switcher.focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(switcher).toBeFocused();
    for (const button of [
        switcher,
        page.getByRole("button", { name: "Compose", exact: true }),
        page.getByRole("button", { name: "Share", exact: true }),
    ]) {
        const bounds = await button.boundingBox();
        expect(bounds?.height).toBeGreaterThanOrEqual(44);
    }
});

test("Given two shared computers, When a person switches away and back, Then input still reaches the selected terminal", async ({
    page,
}) => {
    await using first = await startSharedTerminal(relay.origin, testShell.command);
    await using second = await startSharedTerminal(relay.origin, testShell.command);
    await page.goto(first.link.href);
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
    await page.goto(second.link.href);
    await expect(page.getByText("Live", { exact: true })).toBeVisible();
    const firstId = first.link.pathname.split("/").at(-1);
    const secondId = second.link.pathname.split("/").at(-1);
    if (firstId === undefined || secondId === undefined) {
        throw new Error("Missing Computer address");
    }
    for (const id of [firstId, secondId, firstId]) {
        await page.getByRole("button", { name: /Switch computer/u }).click();
        await page.getByRole("menuitem", { name: `Computer ${id.slice(0, 6)}`, exact: true }).click();
        await expect(page.getByText("Live", { exact: true })).toBeVisible();
        await expect(page).toHaveURL(new URL(`/terminal/${id}`, relay.origin).href);
    }
    const composer = await openComposer(page);
    await composer.fill(testShell.printSum("switched", 20, 22));
    await composer.press("Enter");
    await expect(page.getByTestId("terminal-surface")).toContainText("switched-42");
});
