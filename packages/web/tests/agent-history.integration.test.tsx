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
                { type: "user", message: { content: "An older question." } },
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
                { type: "future-event" },
            ]
                .map((row) => JSON.stringify(row))
                .join("\n")}\n`,
        );
        const started = await runClayton(["start", "--relay", relay.origin], state, undefined, {
            ...process.env,
            HOME: directory.path,
            USERPROFILE: directory.path,
        });
        expect(started.code).toBe(0);
        const app = renderApplication(started.stdout.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
        await app.user.selectOptions(await screen.findByRole("combobox", { name: "Second pane" }), "agents");
        const dialog = await screen.findByRole("region", { name: "Agent history" });
        await app.user.click(within(dialog).getByRole("button", { name: "Claude Code" }));
        await app.user.click(await within(dialog).findByRole("button", { name: /sample-project.*test-session/u }));
        expect(await within(dialog).findByText("Explain this project.")).toBeTruthy();
        expect(await within(dialog).findByText("It is a disk-backed test.")).toBeTruthy();
        expect(within(dialog).getByText("Thinking").closest("details")?.open).toBe(false);
        expect(within(dialog).getByText("Context summary").closest("details")?.open).toBe(false);
        expect(within(dialog).getByText("future-event")).toBeTruthy();
        await app.user.click(within(dialog).getByText("Tool call · Read"));
        expect(within(dialog).getByText("Tool call · Read").closest("details")?.open).toBe(true);
        await app.user.click(within(dialog).getByText("Tool error · Read"));
        expect(within(dialog).getByText("File is absent.")).toBeTruthy();
        expect(within(dialog).queryByText("An older question.")).toBeNull();
        await app.user.click(within(dialog).getByRole("button", { name: "Load older messages" }));
        expect(await within(dialog).findByText("An older question.")).toBeTruthy();
        expect(within(dialog).getAllByText("Explain this project.")).toHaveLength(1);
        await appendFile(
            join(project, "test-session.jsonl"),
            JSON.stringify({ type: "assistant", message: { content: "This arrived after opening the page." } }),
        );
        await appendFile(join(project, "test-session.jsonl"), "\n");
        expect(await within(dialog).findByText("This arrived after opening the page.")).toBeTruthy();
        expect(within(dialog).getAllByText("Explain this project.")).toHaveLength(1);
        expect(within(dialog).getByText("An older question.")).toBeTruthy();
        await writeFile(
            join(project, "test-session.jsonl"),
            JSON.stringify({ type: "assistant", message: { content: "The file was rewritten." } }).concat("\n"),
        );
        expect(await within(dialog).findByText("The file was rewritten.")).toBeTruthy();
        expect(within(dialog).queryByText("An older question.")).toBeNull();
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
            { type: "session_meta", payload: { id: "fixture" } },
            { type: "event_msg", payload: { type: "user_message", message: "Explain the rollout." } },
            item({ type: "message", role: "user", content: [{ type: "input_text", text: "Explain the rollout." }] }),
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
                    content: [{ type: "output_text", text: "An archived response." }],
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
        await app.user.selectOptions(await screen.findByRole("combobox", { name: "Second pane" }), "agents");
        const dialog = within(await screen.findByRole("region", { name: "Agent history" }));
        await app.user.click(dialog.getByRole("button", { name: "Codex" }));
        await app.user.click(await dialog.findByRole("button", { name: /18.*rollout-active/u }));
        expect(await dialog.findByText("This is a Codex response.")).toBeTruthy();
        expect(dialog.getAllByText("Explain the rollout.")).toHaveLength(1);
        expect(dialog.getByText("Thinking").closest("details")?.open).toBe(false);
        await app.user.click(dialog.getByText("Tool call · read_file"));
        expect(dialog.getByText(/sample\.txt/u)).toBeTruthy();
        expect(dialog.getByText("Tool result · read_file")).toBeTruthy();
        await app.user.click(dialog.getByRole("button", { name: "Back" }));
        expect(dialog.queryByRole("button", { name: /auth/u })).toBeNull();
        await app.user.click(await dialog.findByRole("button", { name: /rollout-archived/u }));
        expect(await dialog.findByText("An archived response.")).toBeTruthy();
    } finally {
        cleanup();
        window.localStorage.clear();
        await runClayton(["stop"], state);
        await relay.close();
    }
}, 30_000);
