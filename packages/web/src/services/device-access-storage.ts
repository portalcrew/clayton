import { encryptionSecretSchema, secretSchema } from "@clayton/client";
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
    readonly write: (computerId: string, access: DeviceAccess) => void;
    readonly remove: (computerId: string) => void;
}

const key = (computerId: string) => `clayton:device-access:v1:${computerId}`;

/** Device access in `localStorage`. Stored values are untrusted and validated on every read. */
export function createDeviceAccessStorage(storage: Storage): DeviceAccessStorage {
    return {
        read: (computerId) => {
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
        },
        write: (computerId, access) => storage.setItem(key(computerId), JSON.stringify(access)),
        remove: (computerId) => storage.removeItem(key(computerId)),
    };
}
