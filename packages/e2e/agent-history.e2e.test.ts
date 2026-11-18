import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runClayton, startLocalRelay, temporaryStateDirectory } from "@clayton/test-support";
import { expect, test } from "@playwright/test";

test("Given a saved message with an image and Mermaid source, When I preview them, Then both load in the browser", async ({
    page,
}) => {
    const relay = await startLocalRelay({ built: true });
    await using home = await temporaryStateDirectory();
    const state = join(home.path, "state");
    const workspace = join(home.path, "workspace");
    try {
        const log = join(home.path, ".claude", "projects", "workspace");
        await mkdir(log, { recursive: true });
        await mkdir(workspace);
        await writeFile(
            join(workspace, "pixel.png"),
            Buffer.from(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP0QAAAAASUVORK5CYII=",
                "base64",
            ),
        );
        const fence = String.fromCharCode(96).repeat(3);
        const rows = [
            { type: "user", cwd: workspace, message: { content: "Show the image and diagram." } },
            {
                type: "assistant",
                message: {
                    content: [
                        "![Saved screenshot](pixel.png)",
                        "",
                        fence.concat("mermaid"),
                        "flowchart LR",
                        "    A[Start] --> B[Done]",
                        fence,
                    ].join("\n"),
                },
            },
            {
                type: "user",
                cwd: workspace,
                message: {
                    content: Array.from({ length: 28 }, (_, index) => `Line of the saved prompt ${index}`).join("\n"),
                },
            },
            { type: "assistant", message: { content: "End of the history fixture." } },
        ];
        await writeFile(
            join(log, "example.jsonl"),
            rows
                .map((row) => JSON.stringify(row))
                .join("\n")
                .concat("\n"),
        );
        const run = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: home.path,
            USERPROFILE: home.path,
        });
        expect(run.code, run.stderr).toBe(0);
        await page.goto(run.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await page.getByRole("combobox", { name: "Second pane" }).selectOption("claude");
        const history = page.getByRole("region", { name: "Claude Code history" });
        await history.getByRole("button", { name: /Show the image and diagram/u }).click();
        await history.getByRole("button", { name: "Preview Saved screenshot" }).click();
        await expect(history.getByRole("img", { name: "Saved screenshot" })).toHaveJSProperty("naturalWidth", 1);
        await history.getByRole("button", { name: "Preview diagram" }).click();
        const diagram = history.getByRole("img", { name: "Mermaid diagram" });
        await expect(diagram).toBeVisible();
        await expect(diagram).not.toHaveJSProperty("naturalWidth", 0);
        const fold = history.getByRole("button", { name: "Show full message" });
        await fold.click();
        await expect(history.getByRole("button", { name: "Show less", expanded: true })).toBeVisible();
        const transcript = history.getByRole("region", { name: "Conversation history" });
        await transcript.evaluate((node) => {
            node.scrollTop = 0;
        });
        await history.getByRole("button", { name: "Jump to latest" }).click();
        await expect(history.getByText("End of the history fixture.")).toBeInViewport();
    } finally {
        await runClayton(["stop"], state);
        await relay.close();
    }
});
