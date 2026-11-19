import { startLocalRelay, startSharedTerminal, testShell } from "@clayton/test-support";
import { expect, type Page, test } from "@playwright/test";

async function swipeTerminal(page: Page, beforeRelease?: () => Promise<void>): Promise<void> {
    const box = await page.getByTestId("terminal-surface").locator(".xterm-screen").boundingBox();
    if (box === null) {
        throw new Error("Expected a visible terminal");
    }
    const client = await page.context().newCDPSession(page);
    const x = box.x + Math.round(box.width / 2);
    const y = box.y + Math.round(box.height / 4);
    try {
        const start = Date.now() / 1000;
        await client.send("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: [{ x, y }],
            timestamp: start,
        });
        for (const ratio of [0.13, 0.26, 0.39, 0.52]) {
            await client.send("Input.dispatchTouchEvent", {
                type: "touchMove",
                touchPoints: [{ x, y: y + Math.round(box.height * ratio) }],
                timestamp: start + ratio / 8,
            });
        }
        await beforeRelease?.();
        await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: start + 0.075 });
    } finally {
        await client.detach();
    }
}

test("Given a shell with history on a phone, When I drag or tap the terminal, Then I read earlier rows without the keyboard until I choose to type", async ({
    page,
    hasTouch,
}) => {
    test.skip(!hasTouch, "This journey requires a touch device");
    const relay = await startLocalRelay({ built: true });
    try {
        await using shared = await startSharedTerminal(relay.origin, [
            process.execPath,
            "-e",
            'for (let i = 0; i < 600; i++) console.log("touch-row-" + i); process.stdin.setRawMode(true); process.stdin.on("data", () => console.log("live-output"))',
        ]);
        await page.goto(shared.link.href);
        const surface = page.getByTestId("terminal-surface");
        const latest = page.getByRole("button", { name: "Back to latest output" });
        await expect(surface).toContainText("touch-row-599");
        await expect(surface.locator("textarea")).not.toBeFocused();
        await expect(surface.locator("textarea")).toHaveAttribute("inputmode", "none");
        const firstRow = async () => {
            const text = await surface.locator(".xterm-rows").textContent();
            return Number(/touch-row-(\d+)/u.exec(text ?? "")?.[1]);
        };
        let rowBeforeRelease = Number.NaN;
        await swipeTerminal(page, async () => {
            await expect(latest).toBeVisible();
            rowBeforeRelease = await firstRow();
        });
        await expect.poll(firstRow).toBeLessThan(rowBeforeRelease);
        await expect(surface.locator("textarea")).not.toBeFocused();
        await expect(surface).not.toContainText("touch-row-599");
        // Generate output in the real PTY while the reader is above the bottom.
        await page.getByRole("button", { name: "Enter", exact: true }).tap();
        await expect(latest).toBeVisible();
        await expect(surface).not.toContainText("live-output");
        await latest.tap();
        await expect(surface).toContainText("live-output");
        await expect(surface).toContainText("touch-row-599");
        await expect(surface.locator("textarea")).not.toBeFocused();
        const input = surface.locator("textarea");
        await surface.locator(".xterm-screen").tap();
        await expect(input).toHaveAttribute("inputmode", "none");
        await expect(input).toHaveJSProperty("readOnly", true);
        const typeInTerminal = page.getByRole("button", { name: "Type in terminal" });
        await typeInTerminal.tap();
        await expect(input).toBeFocused();
        await expect(input).toHaveAttribute("inputmode", "text");
        await expect(input).toHaveJSProperty("readOnly", false);
        await expect(typeInTerminal).toHaveAttribute("aria-pressed", "true");
    } finally {
        await relay.close();
    }
});

test("Given a full-screen TUI on a phone, When I drag, Then xterm sends its cursor keys or mouse wheel events", async ({
    page,
    hasTouch,
}) => {
    test.skip(!hasTouch, "This journey requires a touch device");
    const relay = await startLocalRelay({ built: true });
    try {
        const program = String.raw`
            process.stdin.setRawMode(true);
            let enabled = false;
            console.log('waiting for input');
            process.stdin.on('data', (bytes) => {
                const input = bytes.toString();
                if (input === '\r') {
                    if (enabled) return;
                    enabled = true;
                    process.stdout.write('\x1b[?1049h\x1b[?1hTUI ready\r\n');
                } else if (input.includes('\x1bOA')) {
                    process.stdout.write('\x1b[?1000h\x1b[?1006h\x1b[2;1Happlication cursor up');
                } else if (input.includes('\x1b[<64;')) {
                    process.stdout.write('\x1b[3;1HSGR mouse wheel up');
                }
            });
        `;
        await using shared = await startSharedTerminal(relay.origin, [process.execPath, "-e", program]);
        await page.goto(shared.link.href);
        const surface = page.getByTestId("terminal-surface");
        await expect(surface).toContainText("waiting for input");
        await page.getByRole("button", { name: "Enter", exact: true }).tap();
        await expect(surface).toContainText("TUI ready");
        await swipeTerminal(page);
        await expect(surface).toContainText("application cursor up");
        await swipeTerminal(page);
        await expect(surface).toContainText("SGR mouse wheel up");
        await expect(page.getByRole("button", { name: "Back to latest output" })).toHaveCount(0);
        await expect(surface.locator("textarea")).not.toBeFocused();
    } finally {
        await relay.close();
    }
});

test("Given the compose box open on a phone, When the keyboard closes as I tap Send, Then the terminal still runs my text", async ({
    page,
    hasTouch,
}) => {
    test.skip(!hasTouch, "This journey requires a touch device");
    const relay = await startLocalRelay({ built: true });
    try {
        await using shared = await startSharedTerminal(relay.origin, testShell.command);
        await page.goto(shared.link.href);
        await page.getByRole("button", { name: "Compose", exact: true }).tap();
        const composer = page.getByRole("textbox", { name: "Message to the terminal" });
        await expect(composer).toBeFocused();
        await composer.fill(testShell.printSum("tapped", 2, 3));
        const send = await page.getByRole("button", { name: "Send", exact: true }).boundingBox();
        const viewport = page.viewportSize();
        if (send === null || viewport === null) {
            throw new Error("Expected a visible send button");
        }
        const client = await page.context().newCDPSession(page);
        const point = { x: send.x + send.width / 2, y: send.y + send.height / 2 };
        try {
            await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
            // A phone keyboard closing under the finger grows the page and moves the button away from the touch.
            await page.setViewportSize({ width: viewport.width, height: viewport.height + 280 });
            await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        } finally {
            await client.detach();
        }
        await expect(page.getByTestId("terminal-surface")).toContainText("tapped-5");
        await expect(composer).toHaveValue("");
    } finally {
        await relay.close();
    }
});
