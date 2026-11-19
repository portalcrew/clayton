import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runClayton, startLocalRelay, temporaryStateDirectory } from "@clayton/test-support";
import { expect, type Page, test } from "@playwright/test";

async function openAgent(page: Page, label: string) {
    await page.getByRole("combobox", { name: "Second pane" }).selectOption({ label: "Agents" });
    const catalog = page.getByRole("region", { name: "Agent histories" });
    await catalog.getByRole("button", { name: label, exact: true }).click();
}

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
            {
                type: "user",
                cwd: workspace,
                message: {
                    content: [
                        { type: "text", text: "Show the image and diagram." },
                        { type: "image", source: { type: "base64", media_type: "image/png", data: "fixture" } },
                        {
                            type: "document",
                            source: { type: "base64", media_type: "application/pdf", data: "fixture" },
                        },
                    ],
                },
            },
            {
                type: "assistant",
                message: {
                    content: [
                        "$$",
                        "x^2 + y^2 = z^2",
                        "$$",
                        "",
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
                type: "assistant",
                message: {
                    content: [
                        {
                            type: "tool_use",
                            id: "edit-1",
                            name: "Write",
                            input: { file_path: "saved.txt", content: "Saved edit from Claude." },
                        },
                    ],
                },
            },
            {
                type: "user",
                message: { content: [{ type: "tool_result", tool_use_id: "edit-1", content: "Wrote saved.txt" }] },
            },
            {
                type: "assistant",
                message: {
                    content: [
                        {
                            type: "tool_use",
                            id: "read-1",
                            name: "Read",
                            input: { file_path: join(workspace, "pixel.png") },
                        },
                    ],
                },
            },
            {
                type: "user",
                message: { content: [{ type: "tool_result", tool_use_id: "read-1", content: "Read result fixture." }] },
            },
            { type: "assistant", message: { content: "The first turn is complete." } },
            {
                type: "user",
                message: {
                    content: [{ type: "tool_result", tool_use_id: "missing-call", content: "Saved orphan output." }],
                },
            },
            {
                type: "user",
                cwd: workspace,
                message: {
                    content: Array.from({ length: 28 }, (_, index) => `Line of the saved prompt ${index}`).join("\n"),
                },
            },
            {
                type: "assistant",
                message: {
                    content: [
                        {
                            type: "tool_use",
                            id: "edit-1",
                            name: "Write",
                            input: { file_path: "second.txt", content: "Attempted edit in the second turn." },
                        },
                    ],
                },
            },
            {
                type: "user",
                message: {
                    content: [
                        { type: "tool_result", tool_use_id: "edit-1", is_error: true, content: "Second write failed." },
                    ],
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
        await openAgent(page, "Claude Code");
        const history = page.getByRole("region", { name: "Claude Code history" });
        await history.getByRole("button", { name: /Show the image and diagram/u }).click();
        const prompt = history.getByRole("article", { name: "Your message" }).first();
        await expect(prompt.getByText("Image attachment", { exact: true })).toBeVisible();
        await expect(prompt.getByText("Document attachment", { exact: true })).toBeVisible();
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await prompt.getByRole("button", { name: "Copy message" }).click();
        await expect(prompt.getByRole("button", { name: "Copied" })).toBeVisible();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Show the image and diagram.");
        await expect(history.getByRole("group", { name: "Scroll display equation" })).toBeVisible();
        await history.getByRole("button", { name: "Preview Saved screenshot" }).click();
        await expect(history.getByRole("img", { name: "Saved screenshot" })).toHaveJSProperty("naturalWidth", 1);
        await history.getByRole("button", { name: "Preview diagram" }).click();
        const diagram = history.getByRole("img", { name: "Mermaid diagram" });
        await expect(diagram).toBeVisible();
        await expect(diagram).not.toHaveJSProperty("naturalWidth", 0);
        const activity = history.getByText("Edited 1 file and read 1 file", { exact: true });
        await expect(activity).toBeVisible();
        await history.getByRole("button", { name: "Preview pixel.png" }).click();
        await expect(history.getByRole("img", { name: "pixel.png" })).toHaveJSProperty("naturalWidth", 1);
        await activity.click();
        const turns = history.getByRole("region", { name: "Conversation turn" });
        await expect(turns.first().getByText("Failed", { exact: true })).toHaveCount(0);
        await expect(turns.first().getByText("The first turn is complete.", { exact: true })).toBeVisible();
        const closingDetails = turns.first().getByRole("button", {
            name: /Result.*Saved orphan output|saved\.txt \+1 -0/u,
        });
        await expect(closingDetails).toHaveCount(2);
        await expect(closingDetails.first()).toHaveAccessibleName(/Result.*Saved orphan output/u);
        await expect(closingDetails.last()).toHaveAccessibleName("saved.txt +1 -0");
        await expect(turns.first().getByRole("button", { name: "Scroll this message to top" })).toHaveCount(1);
        await expect(turns.last().getByText("Failed", { exact: true })).toBeVisible();
        await expect(history.getByRole("button", { name: /read.*pixel\.png/iu })).toBeVisible();
        const activityDetails = history.getByRole("region", { name: "Tool activity" });
        const inlineDiff = activityDetails.getByRole("button", { name: "Edited saved.txt +1" });
        await inlineDiff.click();
        await expect(activityDetails.getByText("Saved edit from Claude.", { exact: true })).toBeVisible();
        const changedFile = history.getByRole("button", { name: "saved.txt +1 -0" });
        await expect(changedFile).toHaveAttribute("aria-expanded", "false");
        await changedFile.click();
        await expect(changedFile).toHaveAttribute("aria-expanded", "true");
        await expect(history.getByText("Saved edit from Claude.", { exact: true })).toHaveCount(2);
        const fold = history.getByRole("button", { name: "Show full message" });
        await fold.click();
        await expect(history.getByRole("button", { name: "Show less", expanded: true })).toBeVisible();
        const transcript = history.getByRole("region", { name: "Conversation history" });
        await transcript.focus();
        await expect(transcript).toBeFocused();
        await page.keyboard.press("Home");
        const jump = history.getByRole("button", { name: "Jump to latest" });
        await expect(jump).toBeVisible();
        const appendReply = (content: string) =>
            appendFile(
                join(log, "example.jsonl"),
                JSON.stringify({
                    type: "assistant",
                    message: { content },
                }).concat("\n"),
            );
        await appendReply("Reply saved while reading older messages.");
        const later = history.getByText("Reply saved while reading older messages.");
        await expect(later).toBeAttached();
        await expect(later).not.toBeInViewport();
        await jump.click();
        await expect(later).toBeInViewport();
        await appendReply("Reply saved while following.");
        await expect(history.getByText("Reply saved while following.")).toBeInViewport();
    } finally {
        await runClayton(["stop"], state);
        await relay.close();
    }
});

test("Given a long saved conversation, When I scroll across it, Then only nearby turns are rendered", async ({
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
        const records = Array.from({ length: 130 }, (_, index) => [
            { type: "user", cwd: workspace, message: { content: `Question number ${index}` } },
            { type: "assistant", message: { content: `Saved answer number ${index}` } },
        ]).flat();
        records.splice(2, 0, { type: "summary", message: { content: "First saved context summary." } });
        await writeFile(join(log, "long.jsonl"), `${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
        const run = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: home.path,
            USERPROFILE: home.path,
        });
        expect(run.code, run.stderr).toBe(0);
        await page.goto(run.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await openAgent(page, "Claude Code");
        const history = page.getByRole("region", { name: "Claude Code history" });
        await history.getByRole("button", { name: /Question number 0/u }).click();
        const transcript = history.getByRole("region", { name: "Conversation history" });
        const first = transcript.getByText("Question number 0", { exact: true });
        const last = transcript.getByText("Saved answer number 129", { exact: true });
        await expect(last).toBeInViewport();
        const finalTurn = transcript
            .getByRole("region", { name: "Conversation turn" })
            .filter({ has: page.getByText("Saved answer number 129", { exact: true }) });
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await finalTurn.getByRole("button", { name: "Copy message" }).last().click();
        await expect(finalTurn.getByRole("button", { name: "Copied" })).toBeVisible();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Saved answer number 129");
        await expect(first).toHaveCount(0);
        const previousReply = transcript.getByText("Saved answer number 125", { exact: true });
        const previousTurn = transcript
            .getByRole("region", { name: "Conversation turn" })
            .filter({ has: page.getByText("Saved answer number 125", { exact: true }) });
        await previousTurn.getByRole("button", { name: "Scroll this message to top" }).click();
        await expect(previousReply).toBeInViewport();
        await expect(history.getByRole("button", { name: "Jump to latest" })).toBeVisible();
        await transcript.press("Home");
        await expect(first).toBeInViewport();
        await transcript.getByText("Context summary", { exact: true }).click();
        const summary = transcript.getByText("First saved context summary.", { exact: true });
        await expect(summary).toBeVisible();
        await expect(last).not.toBeInViewport();
        await expect(transcript.getByText("Saved answer number 110", { exact: true })).toHaveCount(0);
        await history.getByRole("button", { name: "Jump to latest" }).click();
        await expect(last).toBeInViewport();
        await expect(summary).toHaveCount(0);
        await transcript.press("Home");
        await expect(summary).toBeVisible();
    } finally {
        await runClayton(["stop"], state);
        await relay.close();
    }
});

test("Given Codex history across compacted windows, When I scroll up, Then older messages arrive without moving my reading position", async ({
    page,
    hasTouch,
}) => {
    const relay = await startLocalRelay({ built: true });
    await using home = await temporaryStateDirectory();
    const state = join(home.path, "state");
    const folder = join(home.path, ".codex", "sessions");
    const path = join(folder, "rollout-scroll.jsonl");
    const question = (text: string) => [
        { type: "event_msg", payload: { type: "user_message", message: text } },
        { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } },
    ];
    const reply = (text: string) => ({
        type: "response_item",
        payload: { type: "message", role: "assistant", content: [{ type: "output_text", text }] },
    });
    const lines = (rows: readonly unknown[]) =>
        rows
            .map((row) => JSON.stringify(row))
            .join("\n")
            .concat("\n");
    try {
        await mkdir(folder, { recursive: true });
        await writeFile(
            path,
            lines([
                { type: "session_meta", payload: { id: "scroll", cwd: "/dev/scroll-test" } },
                ...Array.from({ length: 16 }, (_, n) => [
                    ...question(`Earlier question ${n}`),
                    reply(`Earlier reply ${n}`),
                ]).flat(),
                { type: "compacted", payload: { message: "", replacement_history: ["x".repeat(2_300_000)] } },
                ...Array.from({ length: 35 }, (_, n) => [
                    ...question(`Recent question ${n}`),
                    reply(`Recent reply ${n}`),
                ]).flat(),
            ]),
        );
        const started = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: home.path,
            USERPROFILE: home.path,
        });
        expect(started.code).toBe(0);
        await page.goto(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await openAgent(page, "Codex");
        const history = page.getByRole("region", { name: "Codex history" });
        await history.getByRole("button", { name: /Earlier question 0/u }).click();
        const transcript = history.getByRole("region", { name: "Conversation history" });
        const newest = transcript.getByText("Recent reply 34", { exact: true });
        await expect(newest).toBeInViewport();
        await expect(transcript.getByText("Earlier question 0", { exact: true })).toHaveCount(0);
        await expect(history.getByRole("button", { name: /Load (older|earlier) messages/u })).toHaveCount(0);
        await transcript.press("Home");
        const anchor = transcript.getByText("Recent question 0", { exact: true });
        await expect(anchor).toBeInViewport();
        // A positive offset after Home proves that the virtualizer compensated for the rows inserted above.
        await expect.poll(() => transcript.evaluate((element) => element.scrollTop)).toBeGreaterThan(600);
        await expect(anchor).toBeInViewport();
        await appendFile(path, lines([reply("Live reply while reading.")]));
        await expect(anchor).toBeInViewport();
        await expect(transcript.getByText("Live reply while reading.")).not.toBeInViewport();
        await transcript.press("Home");
        await expect(transcript.getByText("Earlier question 0", { exact: true })).toBeInViewport();
        await history.getByRole("button", { name: "Jump to latest" }).click();
        await expect(transcript.getByText("Live reply while reading.")).toBeInViewport();
        await appendFile(path, lines([reply("Live reply while following.")]));
        await expect(transcript.getByText("Live reply while following.")).toBeInViewport();
        if (hasTouch) {
            const box = await transcript.boundingBox();
            if (box === null) {
                throw new Error("Expected a visible conversation");
            }
            const touch = await page.context().newCDPSession(page);
            const x = box.x + box.width / 2;
            try {
                await touch.send("Input.dispatchTouchEvent", {
                    type: "touchStart",
                    touchPoints: [{ x, y: box.y + box.height * 0.2 }],
                });
                for (const fraction of [0.35, 0.55, 0.75, 0.9]) {
                    await touch.send("Input.dispatchTouchEvent", {
                        type: "touchMove",
                        touchPoints: [{ x, y: box.y + box.height * fraction }],
                    });
                }
                await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
            } finally {
                await touch.detach();
            }
        } else {
            await transcript.hover();
            await page.mouse.wheel(0, -250);
        }
        await expect(history.getByRole("button", { name: "Jump to latest" })).toBeVisible();
        await expect(transcript.getByText("Live reply while following.")).not.toBeInViewport();
    } finally {
        await runClayton(["stop"], state);
        await relay.close();
    }
});

test("Given a Gemini document larger than a file chunk, When I open it, Then the browser renders the saved conversation", async ({
    page,
}) => {
    const relay = await startLocalRelay({ built: true });
    await using home = await temporaryStateDirectory();
    const state = join(home.path, "state");
    const history = join(home.path, ".gemini", "tmp", "sample", "chats");
    try {
        await mkdir(history, { recursive: true });
        await writeFile(
            join(history, "session-browser.json"),
            JSON.stringify({
                sessionId: "browser",
                extra: "x".repeat(210_000),
                messages: [
                    { type: "user", content: "Saved question \u{1F34F}" },
                    { type: "gemini", content: "Saved **Gemini reply**." },
                ],
            }),
        );
        const started = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: home.path,
            USERPROFILE: home.path,
        });
        expect(started.code, started.stderr).toBe(0);
        await page.goto(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await openAgent(page, "Gemini");
        const pane = page.getByRole("region", { name: "Gemini history" });
        await pane.getByRole("button", { name: "session-browser.json" }).click();
        const conversation = pane.getByRole("region", { name: "Conversation history" });
        await expect(conversation.getByText("Saved question \u{1F34F}")).toBeVisible();
        await expect(conversation.getByText("Gemini reply", { exact: true })).toBeVisible();
    } finally {
        await runClayton(["stop"], state);
        await relay.close();
    }
});

test("Given OpenCode 2 saved a reply in a live WAL, When I open it, Then Chromium renders the decoded reply", async ({
    page,
}) => {
    const relay = await startLocalRelay({ built: true });
    await using home = await temporaryStateDirectory();
    const state = join(home.path, "state");
    const data = join(home.path, ".local", "share", "opencode");
    try {
        await mkdir(data, { recursive: true });
        using database = new DatabaseSync(join(data, "opencode.db"));
        database.exec(
            "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE session_v2(id,title,directory,time_created,time_updated); CREATE TABLE session_message(id,session_id,type,seq,time_created,time_updated,data);",
        );
        database
            .prepare("INSERT INTO session_v2 VALUES (?,?,?,?,?)")
            .run("session-v2", "OpenCode browser fixture", "/dev/workspace", 1, 2);
        database
            .prepare("INSERT INTO session_message VALUES (?,?,?,?,?,?,?)")
            .run(
                "reply",
                "session-v2",
                "assistant",
                1,
                1,
                2,
                JSON.stringify({ content: [{ type: "text", text: "Rendered from the **live WAL**." }] }),
            );
        const run = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: home.path,
            USERPROFILE: home.path,
        });
        expect(run.code, run.stderr).toBe(0);
        await page.goto(run.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await openAgent(page, "OpenCode 2");
        const history = page.getByRole("region", { name: "OpenCode 2 history" });
        await history.getByRole("button", { name: /OpenCode browser fixture/u }).click();
        await expect(history.locator("strong").getByText("live WAL")).toBeVisible();
    } finally {
        await runClayton(["stop"], state);
        await relay.close();
    }
});

test("Given Cline, Kimi, and Devin save multiple files, When I open their sessions, Then the browser renders their companion transcripts", async ({
    page,
}) => {
    const relay = await startLocalRelay({ built: true });
    await using home = await temporaryStateDirectory();
    const state = join(home.path, "state");
    const folder = join(home.path, ".cline", "data", "sessions", "demo");
    try {
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, "demo.json"), JSON.stringify({ session_id: "demo" }));
        await writeFile(
            join(folder, "demo.messages.json"),
            JSON.stringify({ messages: [{ role: "assistant", content: "Parsed the **companion file**." }] }),
        );
        const kimi = join(home.path, ".kimi-code");
        const kimiSession = join(kimi, "sessions", "workspace", "session_e2e");
        await mkdir(join(kimiSession, "agents", "agent-0"), { recursive: true });
        await writeFile(
            join(kimiSession, "state.json"),
            JSON.stringify({ title: "Kimi browser fixture", agents: { "agent-0": { type: "main" } } }),
        );
        await writeFile(
            join(kimi, "session_index.jsonl"),
            JSON.stringify({ sessionId: "session_e2e", workDir: "/dev/browser-workspace" }).concat("\n"),
        );
        await writeFile(
            join(kimiSession, "agents", "agent-0", "wire.jsonl"),
            JSON.stringify({
                type: "context.append_loop_event",
                event: { type: "content.part", part: { type: "text", text: "Rendered Kimi wire." } },
            }).concat("\n"),
        );
        const devin =
            process.platform === "win32"
                ? join(home.path, "AppData", "Roaming", "devin", "cli")
                : join(home.path, ".local", "share", "devin", "cli");
        await mkdir(join(devin, "agent_logs"), { recursive: true });
        await writeFile(
            join(devin, "agent_logs", "devin-browser.json"),
            JSON.stringify({ session_id: "browser", steps: [{ source: "agent", message: "Rendered Devin export." }] }),
        );
        using db = new DatabaseSync(join(devin, "sessions.db"));
        db.exec(
            "PRAGMA journal_mode=WAL; CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, working_directory TEXT, created_at INTEGER, last_activity_at INTEGER, hidden INTEGER)",
        );
        db.prepare("INSERT INTO sessions VALUES (?,?,?,?,?,?)").run(
            "browser",
            "Devin browser fixture",
            "/dev/devin-workspace",
            1700000000,
            1700000020,
            0,
        );
        const run = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: home.path,
            USERPROFILE: home.path,
        });
        expect(run.code, run.stderr).toBe(0);
        await page.goto(run.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await openAgent(page, "Cline");
        const history = page.getByRole("region", { name: "Cline history" });
        await history.getByRole("button", { name: /demo\.json/u }).click();
        await expect(history.locator("strong").getByText("companion file")).toBeVisible();
        await openAgent(page, "Kimi");
        const kimiHistory = page.getByRole("region", { name: "Kimi history" });
        await kimiHistory.getByRole("button", { name: /Kimi browser fixture/u }).click();
        await expect(kimiHistory.getByText("Rendered Kimi wire.")).toBeVisible();
        await expect(kimiHistory.getByText("browser-workspace", { exact: true })).toBeVisible();
        await openAgent(page, "Devin");
        const devinHistory = page.getByRole("region", { name: "Devin history" });
        await devinHistory.getByRole("button", { name: /Devin browser fixture/u }).click();
        await expect(devinHistory.getByText("Rendered Devin export.")).toBeVisible();
        await expect(devinHistory.getByText("devin-workspace", { exact: true })).toBeVisible();
    } finally {
        await runClayton(["stop"], state);
        await relay.close();
    }
});

test("Given saved Codex history, When I choose it from Agents, Then both panes get a shortcut until reload", async ({
    page,
}) => {
    const relay = await startLocalRelay({ built: true });
    await using home = await temporaryStateDirectory();
    const state = join(home.path, "state");
    const sessions = join(home.path, ".codex", "sessions", "2026", "03", "01");
    try {
        await mkdir(sessions, { recursive: true });
        const rows = [
            { type: "session_meta", payload: { cwd: "/projects/codex-browser" } },
            {
                type: "response_item",
                payload: { type: "message", role: "user", content: "Codex browser fixture." },
            },
            {
                type: "response_item",
                payload: {
                    type: "message",
                    role: "assistant",
                    content: [{ type: "output_text", text: "Rendered from a **saved rollout**." }],
                },
            },
        ];
        await writeFile(
            join(sessions, "rollout-2026-03-01T00-00-00-00000000-0000-4000-8000-000000000004.jsonl"),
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
        const first = page.getByRole("combobox", { name: "First pane" });
        const second = page.getByRole("combobox", { name: "Second pane" });
        await expect(second.getByRole("option", { name: "Codex", exact: true })).toHaveCount(0);
        await second.selectOption({ label: "Agents" });
        const agents = page.getByRole("region", { name: "Agent histories" });
        await expect(agents.getByRole("status")).toHaveText(/^Scanning for saved conversations…$/u);
        await expect(agents.getByRole("button", { name: "Scan again" })).toBeVisible();
        await expect(agents.getByRole("listitem")).toHaveCount(1);
        await expect(agents.getByRole("button", { name: "Claude Code", exact: true })).toHaveCount(0);
        await agents.getByRole("button", { name: "Codex", exact: true }).click();
        await expect(first.getByRole("option", { name: "Codex", exact: true })).toHaveCount(1);
        await expect(second).toHaveValue("codex");
        const history = page.getByRole("region", { name: "Codex history" });
        await history.getByRole("button", { name: /Codex browser fixture/u }).click();
        await expect(history.locator("strong").getByText("saved rollout")).toBeVisible();
        await expect(history.getByText("codex-browser", { exact: true })).toBeVisible();
        await first.selectOption({ label: "Codex" });
        await expect(first).toHaveValue("codex");
        await page.reload();
        await expect(second.getByRole("option", { name: "Agents", exact: true })).toHaveCount(1);
        await expect(second.getByRole("option", { name: "Codex", exact: true })).toHaveCount(0);
    } finally {
        await runClayton(["stop"], state);
        await relay.close();
    }
});

test("Given an Antigravity CLI transcript and workspace cache, When I open history, Then Orca renders the saved project and reply", async ({
    page,
}) => {
    const relay = await startLocalRelay({ built: true });
    await using home = await temporaryStateDirectory();
    const state = join(home.path, "state");
    const root = join(home.path, ".gemini", "antigravity-cli");
    const folder = join(root, "brain", "session-browser", ".system_generated", "logs");
    try {
        await mkdir(folder, { recursive: true });
        await mkdir(join(root, "cache"));
        await writeFile(
            join(root, "cache", "last_conversations.json"),
            JSON.stringify({ "/projects/agy-browser": "session-browser" }),
        );
        await writeFile(
            join(folder, "transcript.jsonl"),
            [
                {
                    source: "USER",
                    type: "REQUEST",
                    content: "<USER_REQUEST>Antigravity browser fixture.</USER_REQUEST>",
                },
                { source: "SYSTEM", type: "INTERNAL", content: "x".repeat(200_000) },
                { source: "MODEL", type: "PLANNER_RESPONSE", content: "Rendered from the **Antigravity export**." },
            ]
                .map((row) => JSON.stringify(row))
                .join("\r\n"),
        );
        const run = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: home.path,
            USERPROFILE: home.path,
        });
        expect(run.code, run.stderr).toBe(0);
        await page.goto(run.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await openAgent(page, "Antigravity");
        const history = page.getByRole("region", { name: "Antigravity history" });
        await history.getByRole("button", { name: /Antigravity browser fixture/u }).click();
        await expect(history.locator("strong").getByText("Antigravity export")).toBeVisible();
        await expect(history.getByText("agy-browser", { exact: true })).toBeVisible();
    } finally {
        await runClayton(["stop"], state);
        await relay.close();
    }
});

test("Given a ZCode WAL transcript, When I scroll to the top, Then Orca preserves sequence order and excludes hidden rows", async ({
    page,
}) => {
    const relay = await startLocalRelay({ built: true });
    await using home = await temporaryStateDirectory();
    const state = join(home.path, "state");
    try {
        const folder = join(home.path, ".zcode", "cli", "db");
        await mkdir(folder, { recursive: true });
        using db = new DatabaseSync(join(folder, "db.sqlite"));
        db.exec(
            "PRAGMA journal_mode=WAL; CREATE TABLE session(id TEXT PRIMARY KEY, title TEXT, directory TEXT, time_created INTEGER, time_updated INTEGER, parent_id TEXT, time_archived INTEGER); CREATE TABLE message(id TEXT PRIMARY KEY, session_id TEXT, data TEXT, time_created INTEGER, time_updated INTEGER, sequence INTEGER); CREATE TABLE part(id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, data TEXT, time_created INTEGER, time_updated INTEGER, sequence INTEGER)",
        );
        db.prepare("INSERT INTO session VALUES (?,?,?,?,?,NULL,NULL)").run(
            "zcode",
            "Saved ZCode session",
            "/projects/zcode-browser",
            10,
            30,
        );
        db.prepare("INSERT INTO session VALUES (?,?,?,?,?,NULL,?)").run(
            "archived",
            "Archived ZCode session",
            "/projects/zcode-browser",
            10,
            30,
            30,
        );
        const insertMessage = db.prepare("INSERT INTO message VALUES (?,?,?,?,?,?)");
        const insertPart = db.prepare("INSERT INTO part VALUES (?,?,?,?,?,?,?)");
        for (let sequence = 23; sequence > 0; sequence--) {
            const id = sequence.toString();
            const hidden = sequence === 19;
            insertMessage.run(
                id,
                "zcode",
                JSON.stringify({
                    role: "assistant",
                    semantics: { transcriptVisibility: hidden ? "hidden" : "visible" },
                }),
                1,
                1,
                sequence,
            );
            insertPart.run(
                id,
                id,
                "zcode",
                JSON.stringify({
                    type: "text",
                    text: hidden ? "Hidden ZCode reply." : ["Saved ZCode reply", id].join(" "),
                }),
                1,
                1,
                0,
            );
        }
        const run = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: home.path,
            USERPROFILE: home.path,
        });
        expect(run.code, run.stderr).toBe(0);
        await page.goto(run.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await openAgent(page, "ZCode");
        const history = page.getByRole("region", { name: "ZCode history" });
        await history.getByRole("button", { name: /Saved ZCode session/u }).click();
        await expect(history.getByText("Saved ZCode reply 23", { exact: true })).toBeVisible();
        await expect(history.getByText("Saved ZCode reply 1", { exact: true })).toHaveCount(0);
        await expect(history.getByText("Hidden ZCode reply.")).toHaveCount(0);
        const transcript = history.getByRole("region", { name: "Conversation history" });
        await expect(history.getByRole("button", { name: /Load (older|earlier) messages/u })).toHaveCount(0);
        await transcript.press("Home");
        await expect(history.getByText("Saved ZCode reply 4", { exact: true })).toBeAttached();
        await transcript.press("Home");
        await expect(history.getByText("Saved ZCode reply 1", { exact: true })).toBeVisible();
        await expect(history.getByText("Saved ZCode reply 23", { exact: true })).toHaveCount(1);
        await expect(history.getByText("Hidden ZCode reply.")).toHaveCount(0);
        expect(await history.getByText(/^Saved ZCode reply \d+$/u).allTextContents()).toEqual(
            Array.from({ length: 23 }, (_, index) => index + 1)
                .filter((sequence) => sequence !== 19)
                .map((sequence) => ["Saved ZCode reply", sequence.toString()].join(" ")),
        );
        await history.getByRole("button", { name: "Back to sessions" }).click();
        await expect(history.getByRole("button", { name: /Archived ZCode session/u })).toHaveCount(0);
    } finally {
        await runClayton(["stop"], state);
        await relay.close();
    }
});

test("Given Hermes profiles on disk and a different daemon environment, When I open history, Then Orca stitches continuations in the browser", async ({
    page,
}) => {
    const relay = await startLocalRelay({ built: true });
    await using home = await temporaryStateDirectory();
    const state = join(home.path, "state");
    const hermes = join(home.path, ".hermes");
    const profile = join(hermes, "profiles", "review");
    try {
        await mkdir(profile, { recursive: true });
        const open = (path: string) => {
            const db = new DatabaseSync(join(path, "state.db"));
            db.exec(
                "PRAGMA journal_mode=WAL; CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT NOT NULL, model TEXT, model_config TEXT, parent_session_id TEXT, started_at REAL NOT NULL, ended_at REAL, end_reason TEXT, cwd TEXT, title TEXT); CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT, tool_call_id TEXT, tool_calls TEXT, timestamp REAL NOT NULL, reasoning TEXT, display_metadata TEXT)",
            );
            return db;
        };
        using db = open(hermes);
        const addSession = db.prepare("INSERT INTO sessions VALUES (?,'cli',NULL,NULL,?,?,?,?,?,?)");
        addSession.run(
            "shared",
            null,
            1800000000,
            1800000050,
            "compression",
            "/projects/hermes-main",
            "Main Hermes session",
        );
        addSession.run("tip", "shared", 1800000050, null, null, null, null);
        using named = open(profile);
        named
            .prepare(
                "INSERT INTO sessions VALUES ('shared','cli',NULL,NULL,NULL,1800000200,NULL,NULL,'/projects/hermes-review','Review profile session')",
            )
            .run();
        named
            .prepare(
                "INSERT INTO messages(session_id,role,content,timestamp) VALUES ('shared','user','Profile-specific question.',1800000201)",
            )
            .run();
        const add = db.prepare(
            "INSERT INTO messages(session_id,role,content,timestamp,tool_call_id,tool_calls,reasoning,display_metadata) VALUES (?,?,?,?,?,?,?,?)",
        );
        add.run("shared", "user", "Original Hermes question.", 1800000001, null, null, null, null);
        add.run("shared", "assistant", "Reply before compression.", 1800000002, null, null, null, null);
        for (let n = 1; n <= 21; n++) {
            add.run(
                "tip",
                "assistant",
                ["Continuation reply", n.toString()].join(" "),
                1800000060 + n,
                null,
                null,
                null,
                null,
            );
        }
        add.run(
            "tip",
            "assistant",
            "Inspecting the **saved project**.",
            1800000090,
            null,
            JSON.stringify([{ id: "test-tool", function: { name: "terminal", arguments: '{"command":"ls"}' } }]),
            "Hermes saved reasoning.",
            null,
        );
        add.run("tip", "tool", "Saved Hermes tool output.", 1800000091, "test-tool", null, null, null);
        add.run("tip", "assistant", "Model-only Hermes message.", 1800000092, null, null, null, '{"model_only":true}');
        const run = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: home.path,
            USERPROFILE: home.path,
            HERMES_HOME: join(home.path, "unused-daemon-hermes-home"),
        });
        expect(run.code, run.stderr).toBe(0);
        await page.goto(run.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await openAgent(page, "Hermes");
        const history = page.getByRole("region", { name: "Hermes history" });
        await history.getByRole("button", { name: /Main Hermes session/u }).click();
        await expect(history.locator("strong").getByText("saved project")).toBeVisible();
        await history.getByRole("button", { name: "Reasoning" }).click();
        await expect(history.getByText("Hermes saved reasoning.", { exact: true })).toBeVisible();
        await history.getByRole("button", { name: /terminal.*ls/iu }).click();
        await expect(history.getByText("Saved Hermes tool output.", { exact: true })).toBeVisible();
        await expect(history.getByText("Original Hermes question.", { exact: true })).toHaveCount(0);
        await expect(history.getByText("Model-only Hermes message.", { exact: true })).toHaveCount(0);
        await history.getByRole("region", { name: "Conversation history" }).press("Home");
        await expect(history.getByText("Original Hermes question.", { exact: true })).toBeVisible();
        await expect(history.getByText("Reply before compression.", { exact: true })).toBeVisible();
        await expect(history.getByText("Continuation reply 21", { exact: true })).toHaveCount(1);
        await expect(history.getByText("Profile-specific question.", { exact: true })).toHaveCount(0);
        await history.getByRole("button", { name: "Back to sessions" }).click();
        await history.getByRole("button", { name: /Review profile session/u }).click();
        await expect(history.getByText("Profile-specific question.", { exact: true })).toBeVisible();
        await expect(history.getByText("Original Hermes question.", { exact: true })).toHaveCount(0);
    } finally {
        await runClayton(["stop"], state);
        await relay.close();
    }
});
