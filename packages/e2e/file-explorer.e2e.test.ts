import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
    type LocalRelay,
    startLocalRelay,
    startSharedTerminal,
    temporaryStateDirectory,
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

test("Given a shared computer, When a person opens Files and transfers an image and PDF, Then files arrive unchanged in both directions and the terminal is untouched", async ({
    page,
}) => {
    await using workspace = await temporaryStateDirectory();
    await mkdir(join(workspace.path, "documents"));
    await writeFile(join(workspace.path, "from-computer.pdf"), "%PDF-1.7\nfrom computer");
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    await page.goto(shared.link.href);
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Files", exact: true });
    await panel.getByRole("textbox", { name: "Folder path" }).fill(workspace.path);
    await panel.getByRole("button", { name: "Go", exact: true }).click();
    const downloading = page.waitForEvent("download");
    await panel.getByRole("button", { name: "Download from-computer.pdf", exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe("from-computer.pdf");
    const saved = await download.path();
    expect(saved).not.toBeNull();
    expect(saved === null ? "" : await readFile(saved, "utf8")).toBe("%PDF-1.7\nfrom computer");
    await panel.getByRole("button", { name: "Open documents", exact: true }).click();
    const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8h0AAAAASUVORK5CYII=",
        "base64",
    );
    await panel.getByLabel("Upload files").setInputFiles([
        { name: "image.png", mimeType: "image/png", buffer: png },
        { name: "uploaded.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nuploaded") },
    ]);
    await expect(panel.getByText("Uploaded 2 files", { exact: true })).toBeVisible();
    await expect(panel.getByRole("button", { name: "Download image.png", exact: true })).toBeVisible();
    expect(await readFile(join(workspace.path, "documents", "image.png"))).toEqual(png);
    expect(await readFile(join(workspace.path, "documents", "uploaded.pdf"), "utf8")).toBe("%PDF-1.7\nuploaded");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await panel.getByRole("button", { name: "Close files", exact: true }).click();
    await expect(page.getByRole("toolbar", { name: "Terminal keys" })).toBeVisible();
    await expect(page.getByTestId("terminal-surface")).not.toContainText("%PDF-1.7");
});
