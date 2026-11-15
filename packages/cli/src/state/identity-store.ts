import { createHash, randomUUID } from "node:crypto";
import { chmod, link, lstat, mkdir, open, readdir, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { ClaytonError, computerIdSchema, encryptionSecretSchema, secretSchema } from "@clayton/client";
import * as v from "valibot";

/** One Clayton identity: the Computer this installation registered with one relay. */
const identitySchema = v.object({
    version: v.literal(1),
    relayOrigin: v.pipe(v.string(), v.url()),
    computerId: computerIdSchema,
    computerCredential: secretSchema("computerCredential"),
    encryptionSecret: encryptionSecretSchema,
    /**
     * A revocation in progress: the credential and encryption secret the Computer switches to, saved before the relay
     * is asked, so an interrupted revocation can be finished. Older CLIs ignore the field.
     */
    pendingRevocation: v.optional(
        v.object({ computerCredential: secretSchema("computerCredential"), encryptionSecret: encryptionSecretSchema }),
    ),
    /**
     * A rotation in progress: the credential the host asked the relay to switch to, saved first so the host can finish
     * the rotation instead of presenting the replaced credential, which the relay treats as theft.
     */
    pendingRotation: v.optional(v.object({ computerCredential: secretSchema("computerCredential") })),
});
export type ComputerIdentity = v.InferOutput<typeof identitySchema>;

/** Before identities were kept per relay, the state directory held a single identity in this file. */
const LEGACY_IDENTITY_FILE = "identity.json";
const IDENTITIES_DIRECTORY = "identities";

/**
 * This installation's identities, one file per relay, each readable only by the operating-system account that created
 * it. Keeping every relay's identity means revoking access can reach every relay a terminal was ever shared through.
 */
export interface IdentityStore {
    readonly read: (relayOrigin: string) => Promise<ComputerIdentity | null>;
    readonly list: () => Promise<readonly ComputerIdentity[]>;
    /**
     * Saves the identity unless one for its relay already exists, atomically across processes, and returns the
     * identity that is stored. Concurrent first starts therefore agree on one Computer.
     */
    readonly create: (identity: ComputerIdentity) => Promise<ComputerIdentity>;
    /** Replaces the stored identity for the same relay, for example with a rotated credential. */
    readonly replace: (identity: ComputerIdentity) => Promise<void>;
    /** Forgets the identity for a relay, after the relay locked its Computer; the next share registers a new one. */
    readonly remove: (relayOrigin: string) => Promise<void>;
}

export function createIdentityStore(stateDirectory: string): IdentityStore {
    const directory = join(stateDirectory, IDENTITIES_DIRECTORY);
    const pathFor = (relayOrigin: string) =>
        join(directory, `${createHash("sha256").update(relayOrigin).digest("hex").slice(0, 32)}.json`);

    // Directories and the legacy identity are settled once per store, before its first operation.
    let prepared: Promise<void> | null = null;
    const prepare = () => {
        prepared ??= (async () => {
            for (const path of [stateDirectory, directory]) {
                await mkdir(path, { recursive: true, mode: 0o700 });
                await chmod(path, 0o700);
            }
            await adoptLegacyIdentity();
        })().catch((error: unknown) => {
            // A failed preparation, such as a permission error the person then fixes, is retried next time.
            prepared = null;
            throw error;
        });
        return prepared;
    };

    const writeTemporary = async (identity: ComputerIdentity): Promise<string> => {
        const temporary = join(directory, `.${randomUUID()}.tmp`);
        const handle = await open(temporary, "wx", 0o600);
        try {
            await handle.writeFile(`${JSON.stringify(identity, undefined, 2)}\n`);
            await handle.sync();
        } finally {
            await handle.close();
        }
        return temporary;
    };

    /**
     * Stores the identity only if its relay has none yet. Linking fails when the target exists, so exactly one
     * concurrent writer wins, where rename would overwrite. Returns whether this call stored it.
     */
    const storeIfAbsent = async (identity: ComputerIdentity): Promise<boolean> => {
        const temporary = await writeTemporary(identity);
        try {
            await link(temporary, pathFor(identity.relayOrigin));
            return true;
        } catch (error) {
            if (isCode(error, "EEXIST")) {
                return false;
            }
            throw error;
        } finally {
            await unlink(temporary).catch(() => undefined);
        }
    };

    const create = async (identity: ComputerIdentity): Promise<ComputerIdentity> => {
        await prepare();
        if (await storeIfAbsent(identity)) {
            return identity;
        }
        const path = pathFor(identity.relayOrigin);
        const existing = await readIdentity(path);
        if (existing === null) {
            throw new ClaytonError("invalid_state_file", `${path} disappeared while it was being created`);
        }
        return existing;
    };

    /** Moves an identity from the single-file layout into the per-relay layout, once. */
    const adoptLegacyIdentity = async () => {
        const legacyPath = join(stateDirectory, LEGACY_IDENTITY_FILE);
        const legacy = await readIdentity(legacyPath);
        if (legacy === null) {
            return;
        }
        await storeIfAbsent(legacy);
        await unlink(legacyPath).catch((error: unknown) => {
            if (!isCode(error, "ENOENT")) {
                throw error;
            }
        });
    };

    return {
        read: async (relayOrigin) => {
            await prepare();
            return await readIdentity(pathFor(relayOrigin));
        },
        list: async () => {
            await prepare();
            const names = (await readdir(directory)).filter((name) => name.endsWith(".json")).toSorted();
            const identities = await Promise.all(names.map((name) => readIdentity(join(directory, name))));
            return identities.filter((identity) => identity !== null);
        },
        create,
        replace: async (identity) => {
            await prepare();
            const temporary = await writeTemporary(identity);
            try {
                // Readers never see a partial file: the complete replacement is renamed over the old one.
                await rename(temporary, pathFor(identity.relayOrigin));
            } catch (cause) {
                await unlink(temporary).catch(() => undefined);
                throw cause;
            }
        },
        remove: async (relayOrigin) => {
            await prepare();
            await unlink(pathFor(relayOrigin)).catch((error: unknown) => {
                if (!isCode(error, "ENOENT")) {
                    throw error;
                }
            });
        },
    };
}

async function readIdentity(path: string): Promise<ComputerIdentity | null> {
    const metadata = await lstat(path).catch((error: unknown) => {
        if (isCode(error, "ENOENT")) {
            return null;
        }
        throw error;
    });
    if (metadata === null) {
        return null;
    }
    if (!metadata.isFile() || !isPrivate(metadata)) {
        throw new ClaytonError(
            "unsafe_state_file",
            `${path} must be a regular file owned by you and readable only by you`,
        );
    }
    let value: unknown;
    try {
        value = JSON.parse(await readFile(path, "utf8"));
    } catch (cause) {
        throw new ClaytonError("invalid_state_file", `${path} is not valid JSON`, { cause });
    }
    const parsed = v.safeParse(identitySchema, value);
    if (!parsed.success) {
        throw new ClaytonError("invalid_state_file", `${path} is not a Clayton identity`);
    }
    return parsed.output;
}

/**
 * On Linux the file must belong to this account and grant nothing to anyone else. Windows has no POSIX permission
 * bits; there the per-user `%LOCALAPPDATA%` directory's access control list protects the file.
 */
function isPrivate(metadata: { readonly mode: number; readonly uid: number }): boolean {
    const uid = process.getuid?.();
    return uid === undefined || ((metadata.mode & 0o077) === 0 && metadata.uid === uid);
}

function isCode(error: unknown, code: string): boolean {
    return error instanceof Error && "code" in error && error.code === code;
}
