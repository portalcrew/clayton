import { computerIdSchema, encryptionSecretSchema, secretSchema } from "@clayton/client";
import * as v from "valibot";

/** What this browser keeps to reopen one Computer's terminal: its device credential and the encryption secret. */
export interface DeviceAccess {
    readonly deviceCredential: string;
    readonly encryptionSecret: string;
    readonly accessExpiresAt: number;
}

const deviceAccessSchema = v.object({
    deviceCredential: secretSchema("deviceCredential"),
    encryptionSecret: encryptionSecretSchema,
    accessExpiresAt: v.pipe(v.number(), v.integer()),
});

export interface DeviceAccessStorage {
    readonly read: (computerId: string) => DeviceAccess | null;
    /** Last visited Computer with readable, unexpired access, including pre-existing browser records. */
    readonly lastComputer: (now: number) => string | null;
    readonly write: (computerId: string, access: DeviceAccess) => void;
    readonly remove: (computerId: string) => void;
}

const PREFIX = "clayton:device-access:v1:";
const LAST = "clayton:last-terminal:v1";
const key = (computerId: string) => `${PREFIX}${computerId}`;

/** Device access in `localStorage`. Stored values are untrusted and validated on every read. */
export function createDeviceAccessStorage(storage: Storage): DeviceAccessStorage {
    const read = (computerId: string): DeviceAccess | null => {
        const raw = storage.getItem(key(computerId));
        if (raw === null) {
            return null;
        }
        let value: unknown;
        try {
            value = JSON.parse(raw);
        } catch {
            storage.removeItem(key(computerId));
            return null;
        }
        const parsed = v.safeParse(deviceAccessSchema, value);
        if (!parsed.success) {
            storage.removeItem(key(computerId));
            return null;
        }
        return parsed.output;
    };
    return {
        read,
        lastComputer: (now) => {
            const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
            const candidates = [
                storage.getItem(LAST),
                ...keys.filter((entry) => entry?.startsWith(PREFIX)).map((entry) => entry?.slice(PREFIX.length)),
            ];
            for (const computerId of candidates) {
                if (!v.is(computerIdSchema, computerId)) {
                    continue;
                }
                const access = read(computerId);
                if (access !== null && access.accessExpiresAt > now) {
                    return computerId;
                }
            }
            return null;
        },
        write: (computerId, access) => {
            storage.setItem(key(computerId), JSON.stringify(access));
            storage.setItem(LAST, computerId);
        },
        remove: (computerId) => storage.removeItem(key(computerId)),
    };
}
