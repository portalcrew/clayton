import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runClayton, startLocalRelay, temporaryStateDirectory } from "@clayton/test-support";
import { cleanup, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { renderApplication } from "./infra/test-app.tsx";

test("Given Claude session files on the computer, When I choose an agent and session, Then I see its saved conversation", async () => {
    const relay = await startLocalRelay();
    await using directory = await temporaryStateDirectory();
    const root = join(directory.path, ".claude", "projects");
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
                            { type: "tool_result", tool_use_id: "call-1", is_error: true, content: "File is absent." },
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
        await app.user.selectOptions(await screen.findByRole("combobox", { name: "Second pane" }), "claude");
        const dialog = await screen.findByRole("region", { name: "Claude Code history" });
        const group = await within(dialog).findByRole("group", { name: "sample-project" });
        expect(within(group).getByRole("button", { name: /A second conversation/u })).toBeTruthy();
        await app.user.click(within(group).getByRole("button", { name: /An older question/u }));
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
}, 30_000);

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
        const group = await dialog.findByRole("group", { name: "codex-project" });
        await app.user.click(within(group).getByRole("button", { name: /Explain the rollout/u }));
        expect(await dialog.findByText("This is a Codex response.")).toBeTruthy();
        const messages = within(dialog.getByRole("list", { name: "Saved conversation" }));
        expect(messages.queryByText("This is the earlier Codex reply.")).toBeNull();
        await app.user.click(dialog.getByRole("button", { name: "Load older messages" }));
        expect(await messages.findByText("This is the earlier Codex reply.")).toBeTruthy();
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
        await app.user.click(await dialog.findByRole("button", { name: /Untitled session/u }));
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
