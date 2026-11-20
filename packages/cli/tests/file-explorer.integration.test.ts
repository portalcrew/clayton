import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
    connectViewer,
    createClaytonApi,
    FILE_CHUNK_BYTES,
    importTerminalKey,
    parseSharingGrant,
} from "@clayton/client";
import {
    computerIdFromLink,
    type LocalRelay,
    runClayton,
    startLocalRelay,
    startSharedTerminal,
    temporaryStateDirectory,
    testShell,
} from "@clayton/test-support";
import { afterAll, beforeAll, expect, test } from "vitest";
import { joinAsViewer } from "./support/test-viewer.ts";

let relay: LocalRelay;
beforeAll(async () => {
    relay = await startLocalRelay();
});
afterAll(async () => {
    await relay.close();
});
const signal = () => AbortSignal.timeout(30_000);
async function ready(viewer: Awaited<ReturnType<typeof joinAsViewer>>) {
    viewer.connection.sendInput(`${testShell.printSum("file-ready", 1, 2)}\r`);
    await viewer.waitForScreen(/file-ready-3/u);
}

test("Given an authorized file explorer, When it uploads and downloads a multi-chunk binary file, Then both copies match and existing files and unsafe names are refused", async () => {
    await using workspace = await temporaryStateDirectory();
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    const viewer = await joinAsViewer(shared.link, undefined, { fileExplorer: true });
    try {
        await ready(viewer);
        const files = viewer.connection.files;
        const bytes = Uint8Array.from({ length: FILE_CHUNK_BYTES * 2 + 31 }, (_, i) => i % 251);
        const path = await files.upload(workspace.path, "binary.pdf", bytes, signal(), () => {});
        expect(new Uint8Array(await readFile(path))).toEqual(bytes);
        expect((await files.list(workspace.path, signal())).entries.map((entry) => entry.name)).toEqual(["binary.pdf"]);
        const downloaded = await files.download(path, signal(), () => {});
        expect(downloaded.name).toBe("binary.pdf");
        expect(downloaded.bytes).toEqual(bytes);
        await expect(
            files.upload(workspace.path, "binary.pdf", new Uint8Array([9]), signal(), () => {}),
        ).rejects.toMatchObject({ code: "file_exists" });
        expect(new Uint8Array(await readFile(path))).toEqual(bytes);
        await expect(files.upload(workspace.path, "../escape.pdf", bytes, signal(), () => {})).rejects.toMatchObject({
            code: "invalid_file_name",
        });
        const empty = await files.upload(workspace.path, "empty.txt", new Uint8Array(0), signal(), () => {});
        expect((await files.download(empty, signal(), () => {})).bytes).toHaveLength(0);
        await expect(files.download(workspace.path, signal(), () => {})).rejects.toMatchObject({
            code: "not_a_file",
        });
    } finally {
        viewer.connection.close();
    }
});

test("Given a partially uploaded file, When its viewer cancels, Then no final or temporary file remains and another transfer can complete", async () => {
    await using workspace = await temporaryStateDirectory();
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    const viewer = await joinAsViewer(shared.link, undefined, { fileExplorer: true });
    try {
        await ready(viewer);
        const controller = new AbortController();
        await expect(
            viewer.connection.files.upload(
                workspace.path,
                "cancelled.pdf",
                new Uint8Array(FILE_CHUNK_BYTES * 3),
                controller.signal,
                () => controller.abort(),
            ),
        ).rejects.toMatchObject({ code: "operation_cancelled" });
        await viewer.connection.files.list(workspace.path, signal());
        expect(await readdir(workspace.path)).toEqual([]);
        await viewer.connection.files.upload(
            workspace.path,
            "complete.txt",
            new Uint8Array([1, 2]),
            signal(),
            () => {},
        );
        expect([...(await readFile(join(workspace.path, "complete.txt")))]).toEqual([1, 2]);
    } finally {
        viewer.connection.close();
    }
});

test("Given a viewer that predates file explorer, When it connects to the new host, Then terminal input works and no file capability is advertised", async () => {
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    const viewer = await joinAsViewer(shared.link);
    try {
        await ready(viewer);
        expect(viewer.connection.files.root()).toBeNull();
        await expect(viewer.connection.files.list("", signal())).rejects.toMatchObject({ code: "files_unsupported" });
    } finally {
        viewer.connection.close();
    }
});

test("Given the published 0.1.0 host, When a new file explorer connects, Then file operations explain the required update while terminal input still works", async () => {
    const legacyEntry = join(
        dirname(fileURLToPath(import.meta.resolve("@clayton/legacy-cli/package.json"))),
        "dist/cli.js",
    );
    await using shared = await startSharedTerminal(relay.origin, testShell.command, { cliEntry: legacyEntry });
    const viewer = await joinAsViewer(shared.link, undefined, { fileExplorer: true });
    try {
        await ready(viewer);
        expect(viewer.connection.files.root()).toBeNull();
        await expect(viewer.connection.files.list("", signal())).rejects.toMatchObject({ code: "files_unsupported" });
        viewer.connection.sendInput(`${testShell.printSum("legacy-still-live", 3, 4)}\r`);
        await viewer.waitForScreen(/legacy-still-live-7/u);
    } finally {
        viewer.connection.close();
    }
});

test("Given bytes that change during an upload, When the transfer commits, Then integrity verification rejects it without leaving a file", async () => {
    await using workspace = await temporaryStateDirectory();
    await using shared = await startSharedTerminal(relay.origin, testShell.command);
    const viewer = await joinAsViewer(shared.link, undefined, { fileExplorer: true });
    try {
        await ready(viewer);
        const bytes = new Uint8Array(FILE_CHUNK_BYTES * 2);
        await expect(
            viewer.connection.files.upload(workspace.path, "corrupt.pdf", bytes, signal(), () => {
                bytes[FILE_CHUNK_BYTES] = 1;
            }),
        ).rejects.toMatchObject({ code: "file_integrity_failed" });
        expect(await readdir(workspace.path)).toEqual([]);
        viewer.connection.sendInput(`${testShell.printSum("still-live", 4, 5)}\r`);
        await viewer.waitForScreen(/still-live-9/u);
    } finally {
        viewer.connection.close();
    }
});

async function joinManagementViewer(output: string, lifetime: AbortController) {
    const link = new URL(output.match(/https?:\/\/\S+\/computer\/\S+#\S+/u)?.[0] ?? "");
    const grant = parseSharingGrant(link.hash);
    if (grant === null) {
        throw new Error("Missing computer invitation");
    }
    const computerId = computerIdFromLink(link);
    const api = createClaytonApi(link.origin, fetch);
    const device = await api.joinDevice(computerId, { ticket: grant.ticket }, signal());
    const ready = Promise.withResolvers<void>();
    const viewer = await connectViewer({
        api,
        origin: link.origin,
        computerId,
        deviceCredential: device.deviceCredential,
        key: await importTerminalKey(grant.encryptionSecret, computerId),
        passive: true,
        fileExplorer: true,
        followProgramStatus: false,
        size: { cols: 80, rows: 24 },
        signal: AbortSignal.any([lifetime.signal, signal()]),
        onManagement: () => ready.resolve(),
        events: {
            onHostOffline: () => undefined,
            onSnapshot: () => undefined,
            onOutput: () => undefined,
            onResized: () => undefined,
            onExited: () => undefined,
            onProgramStatus: () => undefined,
            onClosed: () => undefined,
        },
    });
    try {
        await ready.promise;
        return viewer;
    } catch (error) {
        viewer.close();
        throw error;
    }
}

test("Given a computer invitation, When a viewer runs a JSON script, Then Windows sends structured data through its process pipes", async () => {
    await using workspace = await temporaryStateDirectory();
    const started = await runClayton(["start", "--relay", relay.origin], workspace.path);
    expect(started.code).toBe(0);
    const lifetime = new AbortController();
    try {
        const viewer = await joinManagementViewer(started.stdout, lifetime);
        if (process.platform === "win32") {
            const input = {
                message: 'a newline\nand "quotes" (\u7DB2)',
                nested: { flags: [false, true], value: null },
            };
            const script = [
                "param([string]$JsonInput)",
                "$inputValue = ConvertFrom-Json -InputObject $JsonInput",
                "ConvertTo-Json -InputObject @{ result = $inputValue } -Compress -Depth 8",
            ].join("\n");
            await expect(viewer.files.runJsonScript(script, input, signal())).resolves.toEqual({ result: input });
            await expect(viewer.files.runJsonScript("'not JSON'", null, signal())).rejects.toMatchObject({
                code: "script_invalid_output",
            });
        } else {
            await expect(viewer.files.runJsonScript("'null'", null, signal())).rejects.toMatchObject({
                code: "script_unsupported",
            });
        }
    } finally {
        lifetime.abort();
        await runClayton(["stop"], workspace.path);
    }
});

test("Given an active SQLite WAL database, When a computer viewer runs a read-only query, Then it can page committed rows", async () => {
    await using workspace = await temporaryStateDirectory();
    const state = join(workspace.path, "state");
    const started = await runClayton(["start", "--relay", relay.origin], state);
    expect(started.code).toBe(0);
    const lifetime = new AbortController();
    try {
        const viewer = await joinManagementViewer(started.stdout, lifetime);
        try {
            const live = join(workspace.path, "live.sqlite");
            using writer = new DatabaseSync(live);
            writer.exec(
                "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE sessions(title TEXT); INSERT INTO sessions VALUES('committed'); BEGIN; INSERT INTO sessions VALUES('uncommitted');",
            );
            expect(viewer.files.canReadSqlite()).toBe(true);
            const query = {
                table: "sessions",
                columns: ["title"],
                filters: [],
                order: { column: "title", direction: "asc" as const },
                limit: 1,
                offset: 0,
            };
            expect(await viewer.files.selectSqlite(live, query, signal())).toMatchObject({
                rows: [["committed"]],
                hasMore: false,
            });
            await expect(
                viewer.files.selectSqlite(live, { ...query, table: "sessions; DROP TABLE sessions" }, signal()),
            ).rejects.toMatchObject({ code: "invalid_file_request" });
            expect(viewer.files.canSnapshotSqlite()).toBe(true);
            const snapshotPath = join(workspace.path, "snapshot.sqlite");
            await writeFile(snapshotPath, await viewer.files.snapshotSqlite(live, signal()));
            using snapshot = new DatabaseSync(snapshotPath, { readOnly: true });
            expect(snapshot.prepare("SELECT title FROM sessions").all()).toEqual([{ title: "committed" }]);
        } finally {
            viewer.close();
        }
    } finally {
        lifetime.abort();
        await runClayton(["stop"], state);
    }
});
