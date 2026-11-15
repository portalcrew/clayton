import { createHash, randomBytes } from "node:crypto";
import { chmod, lstat, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ClaytonError } from "@clayton/client";

/**
 * Where the background host listens for this installation's commands, and the secret a command must present.
 *
 * The token lives in the state directory, which only the account that owns it can read. On Linux and macOS the socket
 * sits in a directory only that account may enter. A Windows named pipe has no such directory, so its name is derived
 * from the token: another account cannot know the name, and so cannot create the pipe first to receive the token.
 */
export interface ControlEndpoint {
    readonly path: string;
    readonly token: string;
}

const SQLITE_BUSY = 5;

/**
 * Loaded when first needed rather than imported, so the entry point can quiet the notice Node 22 prints when its SQLite
 * module loads before any command code runs.
 */
const loadSqlite = (): typeof import("node:sqlite") => createRequire(import.meta.url)("node:sqlite");

export async function controlEndpoint(stateDirectory: string): Promise<ControlEndpoint> {
    const token = await readOrCreateToken(stateDirectory);
    const name = createHash("sha256").update(`${stateDirectory}\0${token}`).digest("hex").slice(0, 32);
    if (process.platform === "win32") {
        return { path: `\\\\.\\pipe\\clayton-${name}`, token };
    }
    const directory = `clayton-${String(process.getuid?.() ?? "user")}`;
    const preferred = join(tmpdir(), directory, `${name}.sock`);
    // macOS allows 104 bytes for a socket path, including the terminator; its per-user temporary directory is long.
    return { path: Buffer.byteLength(preferred) < 100 ? preferred : join("/tmp", directory, `${name}.sock`), token };
}

/** Makes the socket's directory private to this account and removes a socket a crashed host left behind. */
export async function prepareEndpoint(endpoint: ControlEndpoint): Promise<void> {
    if (process.platform === "win32") {
        return;
    }
    await mkdir(dirname(endpoint.path), { recursive: true, mode: 0o700 });
    await checkPrivateDirectory(endpoint.path);
    await unlink(endpoint.path).catch((cause: unknown) => {
        if (!isCode(cause, "ENOENT")) {
            throw cause;
        }
    });
}

/** Refuses to talk to a socket another account could have placed or could read. */
export async function checkPrivateDirectory(path: string): Promise<void> {
    if (process.platform === "win32") {
        return;
    }
    const directory = await lstat(dirname(path));
    if (
        !directory.isDirectory() ||
        directory.isSymbolicLink() ||
        directory.uid !== process.getuid?.() ||
        (directory.mode & 0o077) !== 0
    ) {
        throw new ClaytonError("unsafe_control_socket", `${dirname(path)} must be a directory only you can open.`);
    }
}

export async function secureEndpoint(endpoint: ControlEndpoint): Promise<void> {
    if (process.platform !== "win32") {
        await chmod(endpoint.path, 0o600);
    }
}

/**
 * Takes the installation's host lock, or returns null when another host holds it. The lock is a SQLite write
 * transaction, which the operating system releases when the process ends, however it ends.
 */
export function acquireHostLock(stateDirectory: string): (() => void) | null {
    const database = new (loadSqlite().DatabaseSync)(join(stateDirectory, "host.lock"));
    try {
        database.exec("BEGIN IMMEDIATE");
        return () => database.close();
    } catch (cause) {
        database.close();
        if (cause instanceof Error && "errcode" in cause && cause.errcode === SQLITE_BUSY) {
            return null;
        }
        throw cause;
    }
}

/** Whether a background host is running for the installation, by probing its lock. */
export function hostLockHeld(stateDirectory: string): boolean {
    const release = acquireHostLock(stateDirectory);
    release?.();
    return release === null;
}

async function readOrCreateToken(stateDirectory: string): Promise<string> {
    const path = join(stateDirectory, "control.token");
    try {
        return (await readFile(path, "utf8")).trim();
    } catch (cause) {
        if (!isCode(cause, "ENOENT")) {
            throw cause;
        }
    }
    await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
    const token = randomBytes(32).toString("base64url");
    try {
        await writeFile(path, `${token}\n`, { mode: 0o600, flag: "wx" });
        return token;
    } catch (cause) {
        // Another command created it first; both use the one it wrote.
        if (!isCode(cause, "EEXIST")) {
            throw cause;
        }
        return (await readFile(path, "utf8")).trim();
    }
}

export function isCode(cause: unknown, code: string): boolean {
    return cause instanceof Error && "code" in cause && cause.code === code;
}
