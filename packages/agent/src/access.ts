import { chmod, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { ClaytonError, computerIdSchema, encryptionSecretSchema, secretSchema } from "@clayton/client";
import * as v from "valibot";

/**
 * What an agent keeps after joining: everything needed to use the terminal again. It is a secret, like the link it
 * came from. Store it privately; never print, log, commit or forward it.
 */
const terminalAccessSchema = v.object({
    version: v.literal(1),
    origin: v.pipe(v.string(), v.url()),
    computerId: computerIdSchema,
    deviceId: computerIdSchema,
    deviceCredential: secretSchema("deviceCredential"),
    encryptionSecret: encryptionSecretSchema,
    accessExpiresAt: v.pipe(v.number(), v.integer()),
});
export type TerminalAccess = v.InferOutput<typeof terminalAccessSchema>;

export function parseAccess(value: unknown): TerminalAccess {
    const parsed = v.safeParse(terminalAccessSchema, value);
    if (!parsed.success) {
        throw new ClaytonError("invalid_access", "The access object is not one joinTerminal returned.");
    }
    return parsed.output;
}

/**
 * Saves access to a file only this account can read, creating its directory privately. Each step of an agent's work
 * can then run as its own process and `loadAccess` it again.
 */
export async function saveAccess(path: string, access: TerminalAccess): Promise<void> {
    const valid = parseAccess(access);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    // Write a private temporary file, then rename it into place so a reader never sees a partial file.
    const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
    const handle = await open(temporary, "wx", 0o600);
    try {
        await handle.writeFile(`${JSON.stringify(valid, undefined, 2)}\n`);
    } finally {
        await handle.close();
    }
    try {
        await rename(temporary, path);
        await chmod(path, 0o600);
    } catch (cause) {
        await unlink(temporary).catch(() => undefined);
        throw cause;
    }
}

/** Loads access saved by `saveAccess`, validating it like any other untrusted input. */
export async function loadAccess(path: string): Promise<TerminalAccess> {
    let value: unknown;
    try {
        value = JSON.parse(await readFile(path, "utf8"));
    } catch (cause) {
        throw new ClaytonError("invalid_access", `Could not read saved access from ${path}.`, { cause });
    }
    return parseAccess(value);
}
