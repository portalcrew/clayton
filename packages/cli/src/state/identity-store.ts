import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import {
    ClaytonError,
    computerIdSchema,
    encryptionSecretSchema,
    generateEncryptionSecret,
    secretSchema,
} from "@clayton/client";
import * as v from "valibot";

/** This installation's Clayton identity. Readable only by the operating-system account that created it. */
const identitySchema = v.object({
    version: v.literal(1),
    relayOrigin: v.pipe(v.string(), v.url()),
    computerId: computerIdSchema,
    computerCredential: secretSchema("computerCredential"),
    encryptionSecret: encryptionSecretSchema,
});
export type ComputerIdentity = v.InferOutput<typeof identitySchema>;

const IDENTITY_FILE = "identity.json";

export interface IdentityStore {
    readonly read: () => Promise<ComputerIdentity | null>;
    readonly write: (identity: ComputerIdentity) => Promise<void>;
}

export function createIdentityStore(stateDirectory: string): IdentityStore {
    const path = join(stateDirectory, IDENTITY_FILE);
    return {
        read: async () => {
            const metadata = await lstat(path).catch((error: unknown) => {
                if (isMissing(error)) {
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
        },
        write: async (identity) => {
            await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
            await chmod(stateDirectory, 0o700);
            // Write a private temporary file, then rename it over the identity so readers never see a partial file.
            const temporary = join(stateDirectory, `.${IDENTITY_FILE}.${randomUUID()}.tmp`);
            const handle = await open(temporary, "wx", 0o600);
            try {
                await handle.writeFile(`${JSON.stringify(identity, undefined, 2)}\n`);
                await handle.sync();
            } finally {
                await handle.close();
            }
            try {
                await rename(temporary, path);
            } catch (cause) {
                await unlink(temporary).catch(() => undefined);
                throw cause;
            }
        },
    };
}

export function newIdentity(relayOrigin: string, computerId: string, computerCredential: string): ComputerIdentity {
    return { version: 1, relayOrigin, computerId, computerCredential, encryptionSecret: generateEncryptionSecret() };
}

/**
 * On Linux the file must belong to this account and grant nothing to anyone else. Windows has no POSIX permission
 * bits; there the per-user `%LOCALAPPDATA%` directory's access control list protects the file.
 */
function isPrivate(metadata: { readonly mode: number; readonly uid: number }): boolean {
    const uid = process.getuid?.();
    return uid === undefined || ((metadata.mode & 0o077) === 0 && metadata.uid === uid);
}

function isMissing(error: unknown): boolean {
    return error instanceof Error && "code" in error && error.code === "ENOENT";
}
