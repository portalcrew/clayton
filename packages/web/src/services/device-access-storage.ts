import { ClaytonError, computerIdSchema, encryptionSecretSchema, secretSchema } from "@clayton/client";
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

export interface RememberedComputer {
    readonly computerId: string;
    readonly name: string;
}

export interface DeviceAccessStorage {
    readonly readManagement: (computerId: string) => DeviceAccess | null;
    readonly lastManagement: (now: number) => string | null;
    readonly visitManagement: (computerId: string) => void;
    readonly writeManagement: (computerId: string, access: DeviceAccess) => void;
    readonly read: (computerId: string) => DeviceAccess | null;
    /** Last visited Computer with readable, unexpired access, including pre-existing browser records. */
    readonly lastComputer: (now: number) => string | null;
    readonly computers: (now: number) => readonly RememberedComputer[];
    readonly rename: (computerId: string, name: string) => void;
    readonly write: (computerId: string, access: DeviceAccess) => void;
    /** Records an explicit visit without rewriting a device credential. */
    readonly visit: (computerId: string) => void;
    readonly remove: (computerId: string) => void;
}

const PREFIX = "clayton:device-access:v1:";
const MANAGEMENT_PREFIX = "clayton:management-access:v1:";
const LAST_MANAGEMENT = "clayton:last-management:v1";
const managementKey = (computerId: string) => `${MANAGEMENT_PREFIX}${computerId}`;
const LAST = "clayton:last-terminal:v1";
const nameKey = (computerId: string) => `clayton:computer-name:v1:${computerId}`;
const nameSchema = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(60));
const key = (computerId: string) => `${PREFIX}${computerId}`;

/** Device access in `localStorage`. Stored values are untrusted and validated on every read. */
export function createDeviceAccessStorage(storage: Storage): DeviceAccessStorage {
    const readAt = (storageKey: string): DeviceAccess | null => {
        const raw = storage.getItem(storageKey);
        if (raw === null) {
            return null;
        }
        let value: unknown;
        try {
            value = JSON.parse(raw);
        } catch {
            storage.removeItem(storageKey);
            return null;
        }
        const parsed = v.safeParse(deviceAccessSchema, value);
        if (!parsed.success) {
            storage.removeItem(storageKey);
            return null;
        }
        return parsed.output;
    };
    const read = (computerId: string) => readAt(key(computerId));
    const readManagement = (computerId: string) => readAt(managementKey(computerId));
    const storedKeys = () => Array.from({ length: storage.length }, (_, index) => storage.key(index));
    const visitManagement = (computerId: string) => {
        if (v.is(computerIdSchema, computerId) && readManagement(computerId) !== null) {
            storage.setItem(LAST_MANAGEMENT, computerId);
        }
    };
    const computers = (now: number): readonly RememberedComputer[] => {
        const keys = storedKeys();
        const candidates = new Set([
            storage.getItem(LAST),
            ...keys.filter((entry) => entry?.startsWith(PREFIX)).map((entry) => entry?.slice(PREFIX.length)),
        ]);
        const result: RememberedComputer[] = [];
        for (const computerId of candidates) {
            if (!v.is(computerIdSchema, computerId)) {
                continue;
            }
            const access = read(computerId);
            if (access === null || access.accessExpiresAt <= now) {
                continue;
            }
            const name = v.safeParse(nameSchema, storage.getItem(nameKey(computerId)));
            result.push({ computerId, name: name.success ? name.output : `Computer ${computerId.slice(0, 6)}` });
        }
        return result;
    };
    return {
        readManagement,
        visitManagement,
        lastManagement: (now) => {
            const candidates = [
                storage.getItem(LAST_MANAGEMENT),
                ...storedKeys()
                    .reverse()
                    .map((entry) =>
                        entry?.startsWith(MANAGEMENT_PREFIX) ? entry.slice(MANAGEMENT_PREFIX.length) : null,
                    ),
            ];
            return (
                candidates.find(
                    (id) => v.is(computerIdSchema, id) && (readManagement(id)?.accessExpiresAt ?? 0) > now,
                ) ?? null
            );
        },
        writeManagement: (computerId, access) => storage.setItem(managementKey(computerId), JSON.stringify(access)),
        read,
        computers,
        lastComputer: (now) => computers(now)[0]?.computerId ?? null,
        rename: (computerId, name) => {
            const parsed = v.safeParse(nameSchema, name);
            if (!v.is(computerIdSchema, computerId) || !parsed.success) {
                throw new ClaytonError("invalid_computer_name", "Enter a computer name between 1 and 60 characters.");
            }
            storage.setItem(nameKey(computerId), parsed.output);
        },
        write: (computerId, access) => {
            storage.setItem(key(computerId), JSON.stringify(access));
            storage.setItem(LAST, computerId);
        },
        visit: (computerId) => {
            if (v.is(computerIdSchema, computerId) && read(computerId) !== null) {
                storage.setItem(LAST, computerId);
            }
        },
        remove: (computerId) => storage.removeItem(key(computerId)),
    };
}
