import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runClayton, startLocalRelay, temporaryStateDirectory } from "@clayton/test-support";
import { cleanup, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderApplication } from "./infra/test-app.tsx";

test.each([
    { label: "Claude Code", agent: "claude", config: ".claude" },
    { label: "OpenClaude", agent: "openclaude", config: ".openclaude" },
])(
    "Given $label session files, When I choose a session, Then I see its saved conversation",
    async ({ label, agent, config }) => {
        const relay = await startLocalRelay();
        await using directory = await temporaryStateDirectory();
        const root = join(directory.path, config, "projects");
        const project = join(root, "sample-project");
        const state = join(directory.path, "state");
        try {
            await mkdir(project, { recursive: true });
            await writeFile(
                join(project, "test-session.jsonl"),
                `${[
                    { type: "user", cwd: "C:\\dev\\sample-project", message: { content: "An older question." } },
                    { type: "progress", padding: "a".repeat(160_000) },
                    { type: "progress", padding: "b".repeat(160_000) },
                    { type: "user", message: { content: "Explain this project." } },
                    {
                        type: "assistant",
                        message: {
                            content: [
                                { type: "thinking", thinking: "Think through the fixture." },
                                { type: "tool_use", id: "call-1", name: "Read", input: { file_path: "example.txt" } },
                                { type: "text", text: "It is a disk-backed test." },
                            ],
                        },
                    },
                    {
                        type: "user",
                        message: {
                            content: [
                                {
                                    type: "tool_result",
                                    tool_use_id: "call-1",
                                    is_error: true,
                                    content: "File is absent.",
                                },
                            ],
                        },
                    },
                    { type: "summary", summary: "Earlier context." },
                    { type: "api-request-blob", content: "a".repeat(220_000) },
                ]
                    .map((row) => JSON.stringify(row))
                    .join("\n")}\n`,
            );
            await writeFile(
                join(project, "same-project.jsonl"),
                JSON.stringify({
                    type: "user",
                    cwd: "C:\\dev\\sample-project",
                    message: { content: "A second conversation." },
                }).concat("\n"),
            );
            const started = await runClayton(["start", "--relay", relay.origin], state, undefined, {
                ...process.env,
                HOME: directory.path,
                USERPROFILE: directory.path,
            });
            expect(started.code).toBe(0);
            const app = renderApplication(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
            await app.user.selectOptions(await screen.findByRole("combobox", { name: "Second pane" }), agent);
            const dialog = await screen.findByRole("region", { name: `${label} history` });
            const second = await within(dialog).findByRole("button", { name: /A second conversation/u });
            const first = await within(dialog).findByRole("button", { name: /An older question/u });
            expect(second.closest("fieldset")).toBe(first.closest("fieldset"));
            await app.user.click(first);
            expect(await within(dialog).findByText("Explain this project.")).toBeTruthy();
            expect(await within(dialog).findByText("It is a disk-backed test.")).toBeTruthy();
            expect(within(dialog).getByText("Thinking").closest("details")?.open).toBe(false);
            expect(within(dialog).getByText("Context summary").closest("details")?.open).toBe(false);
            expect(within(dialog).queryByText("api-request-blob")).toBeNull();
            const read = within(dialog).getByText("example.txt").closest("details");
            expect(read?.open).toBe(false);
            expect(read?.querySelector("summary")?.textContent).toContain("Failed");
            await app.user.click(within(dialog).getByText("example.txt"));
            expect(read?.open).toBe(true);
            expect(read?.textContent).toContain("File is absent.");
            expect(within(dialog).queryByText("Tool error · Read")).toBeNull();
            const messages = within(within(dialog).getByRole("list", { name: "Saved conversation" }));
            expect(messages.queryByText("An older question.")).toBeNull();
            await app.user.click(within(dialog).getByRole("button", { name: "Load older messages" }));
            expect(await messages.findByText("An older question.")).toBeTruthy();
            expect(within(dialog).getAllByText("Explain this project.")).toHaveLength(1);
            await appendFile(
                join(project, "test-session.jsonl"),
                JSON.stringify({ type: "assistant", message: { content: "This arrived after opening the page." } }),
            );
            await appendFile(join(project, "test-session.jsonl"), "\n");
            expect(await within(dialog).findByText("This arrived after opening the page.")).toBeTruthy();
            expect(within(dialog).getAllByText("Explain this project.")).toHaveLength(1);
            expect(messages.getByText("An older question.")).toBeTruthy();
            await writeFile(
                join(project, "test-session.jsonl"),
                JSON.stringify({ type: "assistant", message: { content: "The file was rewritten." } }).concat("\n"),
            );
            expect(await within(dialog).findByText("The file was rewritten.")).toBeTruthy();
            expect(messages.queryByText("An older question.")).toBeNull();
        } finally {
            cleanup();
            window.localStorage.clear();
            await runClayton(["stop"], state);
            await relay.close();
        }
    },
    30_000,
);

test("Given Codex rollout files in session and archive folders, When I open Codex history, Then I can read both and identify tools", async () => {
    const relay = await startLocalRelay();
    await using directory = await temporaryStateDirectory();
    const root = join(directory.path, ".codex");
    const project = join(root, "sessions", "2026", "11", "18");
    const archived = join(root, "archived_sessions");
    const state = join(directory.path, "state");
    const item = (payload: object) => ({ type: "response_item", payload });
    try {
        await mkdir(project, { recursive: true });
        await mkdir(archived, { recursive: true });
        await writeFile(join(root, "auth.jsonl"), "not a session");
        await Promise.all(
            Array.from({ length: 18 }, (_, index) =>
                writeFile(
                    join(project, `rollout-background-${index}.jsonl`),
                    JSON.stringify(item({ type: "metadata", padding: "x".repeat(194_000) })).concat("\n"),
                ),
            ),
        );
        const rows = [
            { type: "session_meta", payload: { id: "fixture", cwd: "/dev/codex-project" } },
            { type: "event_msg", payload: { type: "user_message", message: "Explain the rollout." } },
            item({ type: "message", role: "user", content: [{ type: "input_text", text: "Explain the rollout." }] }),
            item({
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "This is the earlier Codex reply." }],
            }),
            { type: "compacted", payload: { message: "", replacement_history: ["x".repeat(2_300_000)] } },
            item({ type: "reasoning", summary: [{ type: "summary_text", text: "Inspect the fixture." }] }),
            item({ type: "function_call", name: "read_file", call_id: "call-1", arguments: '{"path":"sample.txt"}' }),
            item({ type: "function_call_output", call_id: "call-1", output: "Example output" }),
            {
                type: "event_msg",
                payload: {
                    type: "item_completed",
                    item: {
                        type: "AgentMessage",
                        content: [{ type: "Text", text: "Reply from a completed Codex turn." }],
                    },
                },
            },
            item({
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: "This is a Codex response." }],
            }),
        ];
        await writeFile(
            join(project, "rollout-active.jsonl"),
            rows
                .map((row) => JSON.stringify(row))
                .join("\n")
                .concat("\n"),
        );
        await writeFile(
            join(archived, "rollout-archived.jsonl"),
            JSON.stringify({
                type: "event_msg",
                payload: { type: "user_message", message: "Archived Codex fixture" },
            }).concat("\n") +
                JSON.stringify(
                    item({
                        type: "message",
                        role: "assistant",
                        content: [
                            {
                                type: "output_text",
                                text: [
                                    "An archived response.",
                                    "## Build steps",
                                    "- Run the test",
                                    "[Release notes](https://example.com/release)",
                                    "| Status |\n| --- |\n| Passed |",
                                    "`pnpm test`",
                                    "```ts\nconst answer = 42;\n```",
                                    "```diff\n--- a/example.txt\n+++ b/example.txt\n@@ -1 +1 @@\n-before\n+after\n```",
                                    "![Remote pixel](https://example.com/pixel.png)",
                                    "[Unsafe link](javascript:alert%281%29)",
                                ].join("\n\n"),
                            },
                        ],
                    }),
                ).concat("\n"),
        );
        const started = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: directory.path,
            USERPROFILE: directory.path,
        });
        expect(started.code).toBe(0);
        const app = renderApplication(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await app.user.selectOptions(await screen.findByRole("combobox", { name: "Second pane" }), "codex");
        const dialog = within(await screen.findByRole("region", { name: "Codex history" }));
        expect(await dialog.findByText("Reading session titles...")).toBeTruthy();
        expect(dialog.getAllByRole("button", { name: /Untitled session/u }).length).toBeGreaterThan(0);
        const group = await dialog.findByRole("group", { name: "codex-project" });
        await app.user.click(within(group).getByRole("button", { name: /Explain the rollout/u }));
        expect(await dialog.findByText("This is a Codex response.")).toBeTruthy();
        expect(dialog.getByText("Reply from a completed Codex turn.")).toBeTruthy();
        const messages = within(dialog.getByRole("list", { name: "Saved conversation" }));
        expect(messages.queryByText("This is the earlier Codex reply.")).toBeNull();
        await app.user.click(dialog.getByRole("button", { name: "Load older messages" }));
        expect(await messages.findByText("This is the earlier Codex reply.", {}, { timeout: 5_000 })).toBeTruthy();
        expect(messages.getAllByText("Explain the rollout.")).toHaveLength(1);
        expect(dialog.queryByRole("button", { name: "Load older messages" })).toBeNull();
        expect(dialog.getByText("Thinking").closest("details")?.open).toBe(false);
        await app.user.click(dialog.getByText(/Agent activity/u));
        const read = dialog.getByText("sample.txt");
        await app.user.click(read);
        expect(read.closest("details")?.textContent).toContain("Example output");
        expect(dialog.queryByText("Tool result · read_file")).toBeNull();
        await app.user.click(dialog.getByRole("button", { name: "Back to sessions" }));
        expect(dialog.queryByRole("button", { name: /auth/u })).toBeNull();
        const archive = await dialog.findByRole("button", { name: /Archived Codex fixture/u });
        await app.user.click(archive);
        expect(await dialog.findByRole("heading", { name: "Build steps" })).toBeTruthy();
        expect(dialog.getByText("Run the test").closest("li")).toBeTruthy();
        expect(dialog.getByRole("link", { name: "Release notes" }).getAttribute("href")).toBe(
            "https://example.com/release",
        );
        expect(dialog.getByRole("table")).toBeTruthy();
        expect(dialog.getByText("pnpm test").tagName).toBe("CODE");
        const code = dialog.getByRole("group", { name: "TypeScript code" });
        expect((await within(code).findByText("const")).style.color).not.toBe("");
        const wrap = within(code).getByRole("button", { name: "Wrap lines" });
        await app.user.click(wrap);
        expect(within(code).getByRole("button", { name: "Disable line wrap", pressed: true })).toBeTruthy();
        await app.user.click(within(code).getByRole("button", { name: "Copy code" }));
        expect(await navigator.clipboard.readText()).toBe("const answer = 42;\n");
        const diff = within(dialog.getByRole("region", { name: "Diff" }));
        expect(diff.getByText("-before").classList.contains("text-chat-diff-removed")).toBe(true);
        expect(diff.getByText("+after").classList.contains("text-chat-diff-added")).toBe(true);
        expect(diff.getByText("+++ b/example.txt").classList.contains("text-chat-diff-added")).toBe(false);
        expect(dialog.queryByRole("img", { name: "Remote pixel" })).toBeNull();
        expect(dialog.queryByRole("link", { name: "Unsafe link" })).toBeNull();
    } finally {
        cleanup();
        window.localStorage.clear();
        await runClayton(["stop"], state);
        await relay.close();
    }
}, 30_000);

test("Given a saved CodeBuddy transcript, When I open its project and session, Then I can read the saved messages", async () => {
    const relay = await startLocalRelay();
    await using directory = await temporaryStateDirectory();
    const project = join(directory.path, ".codebuddy", "projects", "encoded-project");
    const state = join(directory.path, "state");
    const workspace = join(directory.path, "real-workspace");
    try {
        await mkdir(project, { recursive: true });
        await mkdir(workspace);
        await writeFile(join(workspace, "README.md"), "# Fixture");
        await writeFile(
            join(workspace, "sample.png"),
            Buffer.from(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jP0QAAAAASUVORK5CYII=",
                "base64",
            ),
        );
        const rows = [
            { type: "ai-title", aiTitle: "Review CodeBuddy", cwd: workspace },
            {
                type: "message",
                role: "user",
                content: [{ type: "input_text", text: "How is this project organized?" }],
            },
            {
                type: "message",
                role: "assistant",
                content: [
                    {
                        type: "output_text",
                        text: "The source lives in **src**. [Read the guide](README.md#L4)\n\n![Sample screenshot](sample.png)",
                    },
                ],
            },
            {
                type: "function_call",
                name: "apply_patch",
                callId: "fixture-edit",
                arguments: "*** Begin Patch\n*** Add File: new.txt\n+Created by CodeBuddy\n*** End Patch",
            },
            { type: "function_call_result", callId: "fixture-edit", output: "Applied" },
            { type: "message", role: "user", content: "Thanks. What is next?" },
            { type: "message", role: "assistant", content: "Run the checks." },
        ];
        await writeFile(
            join(project, "session.jsonl"),
            rows
                .map((row) => JSON.stringify(row))
                .join("\n")
                .concat("\n"),
        );
        const started = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: directory.path,
            USERPROFILE: directory.path,
        });
        expect(started.code).toBe(0);
        const app = renderApplication(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await app.user.selectOptions(await screen.findByRole("combobox", { name: "Second pane" }), "codebuddy");
        const dialog = within(await screen.findByRole("region", { name: "CodeBuddy history" }));
        const group = await dialog.findByRole("group", { name: "real-workspace" });
        await app.user.click(within(group).getByRole("button", { name: /Review CodeBuddy/u }));
        expect(await dialog.findByText("How is this project organized?")).toBeTruthy();
        expect((await dialog.findByText("src")).tagName).toBe("STRONG");
        const turns = dialog.getAllByRole("region", { name: "Conversation turn" });
        expect(turns).toHaveLength(2);
        const firstTurn = within(turns[0] ?? dialog.getByText("How is this project organized?"));
        await app.user.click(firstTurn.getByText("1 changed file"));
        const file = firstTurn.getByText("new.txt", { selector: "summary span" });
        await app.user.click(file);
        expect(file.closest("details")?.querySelector(".text-chat-diff-added")?.textContent).toBe(
            "+Created by CodeBuddy",
        );
        await app.user.click(firstTurn.getByRole("button", { name: "Preview Sample screenshot" }));
        expect(await firstTurn.findByRole("img", { name: "Sample screenshot" })).toBeTruthy();
        await app.user.click(firstTurn.getByRole("button", { name: "Read the guide" }));
        const files = within(await screen.findByRole("region", { name: "Files" }));
        expect(await files.findByText("README.md")).toBeTruthy();
        expect(files.getByText("README.md").closest("li")?.getAttribute("aria-current")).toBe("true");
        const apply = dialog.getByText("apply patch");
        await app.user.click(apply);
        expect(apply.closest("details")?.querySelector(".text-chat-diff-added")?.textContent).toBe(
            "+Created by CodeBuddy",
        );
        expect(dialog.getByText("Applied")).toBeTruthy();
    } finally {
        cleanup();
        window.localStorage.clear();
        await runClayton(["stop"], state);
        await relay.close();
    }
}, 30_000);

test("Given Grok Build chat histories, When I open a project session, Then I see actual prompts and new replies", async () => {
    const relay = await startLocalRelay();
    await using directory = await temporaryStateDirectory();
    const project = join(directory.path, ".grok", "sessions", encodeURIComponent("C:\\dev\\sample-grok"), "session-1");
    const state = join(directory.path, "state");
    const transcript = join(project, "chat_history.jsonl");
    const rows = [
        { type: "user", content: "<user_info>bootstrap information</user_info><rules>internal</rules>" },
        { type: "user", synthetic_reason: "context", content: "Injected setup prompt" },
        { type: "user", content: "<user_query>Explain Grok history.</user_query>" },
        { type: "reasoning", summary: [{ text: "Check the source file." }] },
        { type: "assistant", content: "Grok saved **this answer**." },
    ];
    try {
        await mkdir(project, { recursive: true });
        await writeFile(
            transcript,
            rows
                .map((row) => JSON.stringify(row))
                .join("\n")
                .concat("\n"),
        );
        await writeFile(
            join(project, "chat_history.jsonl.backup.jsonl"),
            '{"type":"user","content":"A non-chat file"}\n',
        );
        const started = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: directory.path,
            USERPROFILE: directory.path,
        });
        expect(started.code).toBe(0);
        const app = renderApplication(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await app.user.selectOptions(await screen.findByRole("combobox", { name: "Second pane" }), "grok");
        const history = within(await screen.findByRole("region", { name: "Grok Build history" }));
        const group = await history.findByRole("group", { name: "sample-grok" });
        const session = await within(group).findByRole("button", { name: /Explain Grok history/u });
        expect(within(group).getAllByRole("button")).toHaveLength(1);
        await app.user.click(session);
        const conversation = within(await history.findByRole("region", { name: "Conversation history" }));
        expect(await conversation.findByText("Explain Grok history.")).toBeTruthy();
        expect((await conversation.findByText("this answer")).tagName).toBe("STRONG");
        expect(conversation.queryByText(/bootstrap information|Injected setup prompt|A non-chat file/u)).toBeNull();
        expect(history.getByText("Thinking").closest("details")?.open).toBe(false);
        await history.findByText("Live");
        await appendFile(transcript, '{"type":"assistant","content":"Grok appended another reply."}\n');
        expect(await history.findByText("Grok appended another reply.")).toBeTruthy();
    } finally {
        cleanup();
        window.localStorage.clear();
        await runClayton(["stop"], state);
        await relay.close();
    }
}, 30_000);

test("Given Oh My Pi sessions in its default and profile folders, When I open history, Then both conversations are available", async () => {
    const relay = await startLocalRelay();
    await using directory = await temporaryStateDirectory();
    const state = join(directory.path, "state");
    const roots = [
        join(directory.path, ".omp", "agent", "sessions", "project-one"),
        join(directory.path, ".omp", "profiles", "work", "agent", "sessions", "project-two"),
    ];
    try {
        for (const [index, root] of roots.entries()) {
            await mkdir(root, { recursive: true });
            const rows = [
                { type: "session", version: 3, cwd: `/dev/project-${index + 1}` },
                { type: "title", v: 1, title: `Saved workspace ${index}`, source: "user" },
                { type: "message", id: "user", parentId: null, message: { role: "user", content: "What was saved?" } },
                {
                    type: "message",
                    id: "answer",
                    parentId: "user",
                    message: { role: "assistant", content: `OMP reply **${index}**.` },
                },
            ];
            await writeFile(
                join(root, "session.jsonl"),
                rows
                    .map((row) => JSON.stringify(row))
                    .join("\n")
                    .concat("\n"),
            );
        }
        const started = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: directory.path,
            USERPROFILE: directory.path,
        });
        expect(started.code).toBe(0);
        const app = renderApplication(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await app.user.selectOptions(await screen.findByRole("combobox", { name: "Second pane" }), "omp");
        const history = within(await screen.findByRole("region", { name: "Oh My Pi history" }));
        const defaultProject = await history.findByRole("group", { name: "project-1" });
        expect(await within(defaultProject).findByRole("button", { name: /Saved workspace 0/u })).toBeTruthy();
        const profileProject = await history.findByRole("group", { name: "project-2" });
        await app.user.click(await within(profileProject).findByRole("button", { name: /Saved workspace 1/u }));
        const conversation = within(await history.findByRole("region", { name: "Conversation history" }));
        expect(await conversation.findByText("What was saved?")).toBeTruthy();
        expect((await conversation.findByText("1")).tagName).toBe("STRONG");
    } finally {
        cleanup();
        window.localStorage.clear();
        await runClayton(["stop"], state);
        await relay.close();
    }
}, 30_000);

test("Given Orca AI Vault JSONL formats, When I switch Agent panes, Then each shows its saved conversation", async () => {
    const relay = await startLocalRelay();
    await using directory = await temporaryStateDirectory();
    const state = join(directory.path, "state");
    function graph(role: string, text: string) {
        return { type: "message", message: { role, content: [{ type: "text", text }] } };
    }
    const shared = [graph("user", "What did we save?"), graph("assistant", "A **saved reply**.")];
    const fixtures = [
        { id: "pi", label: "Pi", path: ".pi/agent/sessions/project/test.jsonl", rows: shared },
        { id: "prime-agent", label: "Prime Agent", path: ".prime/agent/sessions/project/test.jsonl", rows: shared },
        { id: "openclaw", label: "OpenClaw", path: ".openclaw/agents/main/sessions/test.jsonl", rows: shared },
        {
            id: "qoder",
            label: "Qoder",
            path: ".qoder/projects/sample/test.jsonl",
            rows: shared.map((row) => ({ ...row, type: row.message.role })),
        },
        { id: "droid", label: "Droid", path: ".factory/sessions/project/test.jsonl", rows: shared },
        {
            id: "cursor",
            label: "Cursor",
            path: ".cursor/projects/project/agent-transcripts/test/test.jsonl",
            rows: shared.map((row) => ({ ...row, role: row.message.role })),
        },
        {
            id: "copilot",
            label: "GitHub Copilot",
            path: ".copilot/session-state/project/events.jsonl",
            rows: shared.map((row) => ({
                type: `${row.message.role}.message`,
                data: { content: row.message.content[0]?.text },
            })),
        },
    ];
    try {
        for (const fixture of fixtures) {
            const file = join(directory.path, fixture.path);
            await mkdir(join(file, ".."), { recursive: true });
            await writeFile(
                file,
                fixture.rows
                    .map((row) => JSON.stringify(row))
                    .join("\n")
                    .concat("\n"),
            );
        }
        const started = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: directory.path,
            USERPROFILE: directory.path,
        });
        expect(started.code).toBe(0);
        const app = renderApplication(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        const pane = await screen.findByRole("combobox", { name: "Second pane" });
        for (const fixture of fixtures) {
            await app.user.selectOptions(pane, fixture.id);
            const history = within(await screen.findByRole("region", { name: `${fixture.label} history` }));
            await app.user.click(await history.findByRole("button", { name: /What did we save/u }));
            const conversation = within(await history.findByRole("region", { name: "Conversation history" }));
            expect((await conversation.findByText("saved reply")).tagName).toBe("STRONG");
        }
    } finally {
        cleanup();
        window.localStorage.clear();
        await runClayton(["stop"], state);
        await relay.close();
    }
}, 30_000);

test("Given an OpenCode WAL transcript, When I load older messages, Then the rowid cursor includes earlier replies once", async () => {
    const relay = await startLocalRelay();
    await using directory = await temporaryStateDirectory();
    const root = join(directory.path, ".local", "share", "opencode");
    const state = join(directory.path, "state");
    try {
        await mkdir(root, { recursive: true });
        using db = new DatabaseSync(join(root, "opencode.db"));
        db.exec(
            "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE session(id,title,directory,time_updated); CREATE TABLE message(id,session_id,data); CREATE TABLE part(id,message_id,session_id,data);",
        );
        db.prepare("INSERT INTO session VALUES (?,?,?,?)").run(
            "fixture",
            "Saved OpenCode chat",
            "/dev/opencode-fixture",
            42,
        );
        const addMessage = db.prepare("INSERT INTO message VALUES (?,?,?)");
        const addPart = db.prepare("INSERT INTO part VALUES (?,?,?,?)");
        for (let index = 0; index < 22; index++) {
            const id = `message-${index}`;
            addMessage.run(id, "fixture", JSON.stringify({ role: index % 2 ? "assistant" : "user" }));
            addPart.run(id, id, "fixture", JSON.stringify({ type: "text", text: `Saved message ${index}` }));
        }
        addPart.run("oversized", "message-20", "fixture", JSON.stringify({ type: "text", text: "x".repeat(120_000) }));
        const started = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: directory.path,
            USERPROFILE: directory.path,
        });
        expect(started.code).toBe(0);
        const app = renderApplication(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await app.user.selectOptions(await screen.findByRole("combobox", { name: "Second pane" }), "opencode");
        const history = within(await screen.findByRole("region", { name: "OpenCode history" }));
        await app.user.click(await history.findByRole("button", { name: /Saved OpenCode chat/u }));
        const newest = await history.findByText("Saved message 21", {}, { timeout: 8000 });
        expect(newest).toBeTruthy();
        expect(history.getByText("A saved message part was too large to read.")).toBeTruthy();
        expect(history.queryByText("Saved message 0")).toBeNull();
        await app.user.click(history.getByRole("button", { name: "Load older messages" }));
        expect(await history.findByText("Saved message 0", {}, { timeout: 5000 })).toBeTruthy();
        expect(history.getAllByText("Saved message 21")).toHaveLength(1);
        expect(history.queryByRole("button", { name: "Load older messages" })).toBeNull();
    } finally {
        cleanup();
        window.localStorage.clear();
        await runClayton(["stop"], state);
        await relay.close();
    }
}, 30_000);
