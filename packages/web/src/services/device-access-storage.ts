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
    readonly managementComputers: (now: number) => readonly RememberedComputer[];
    readonly removeManagement: (computerId: string) => void;
    readonly lastManagement: (now: number) => string | null;
    readonly visitManagement: (computerId: string) => void;
    readonly writeManagement: (computerId: string, access: DeviceAccess) => void;
    readonly read: (computerId: string) => DeviceAccess | null;
    /** Last visited Computer with readable, unexpired access, including pre-existing browser records. */
    readonly lastComputer: (now: number) => string | null;
    readonly computers: (now: number) => readonly RememberedComputer[];
    readonly name: (id: string) => string | null;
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
    const name = (id: string) => {
        const parsed = v.safeParse(nameSchema, storage.getItem(nameKey(id)));
        return parsed.success ? parsed.output : null;
    };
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
    const rememberedComputers = (
        now: number,
        prefix: string,
        lastVisited: string | null,
        keys: readonly (string | null)[],
    ): readonly RememberedComputer[] => {
        const candidates = new Set([
            lastVisited,
            ...keys.map((entry) => (entry?.startsWith(prefix) ? entry.slice(prefix.length) : null)),
        ]);
        const result: RememberedComputer[] = [];
        for (const computerId of candidates) {
            if (!v.is(computerIdSchema, computerId)) {
                continue;
            }
            const access = readAt(prefix + computerId);
            if (access === null || access.accessExpiresAt <= now) {
                continue;
            }
            result.push({ computerId, name: name(computerId) ?? `Computer ${computerId.slice(0, 6)}` });
        }
        return result;
    };
    const computers = (now: number) => rememberedComputers(now, PREFIX, storage.getItem(LAST), storedKeys());
    const managementComputers = (now: number) =>
        rememberedComputers(now, MANAGEMENT_PREFIX, storage.getItem(LAST_MANAGEMENT), storedKeys().reverse());
    return {
        readManagement,
        visitManagement,
        managementComputers,
        removeManagement: (computerId) => storage.removeItem(managementKey(computerId)),
        lastManagement: (now) => managementComputers(now)[0]?.computerId ?? null,
        writeManagement: (computerId, access) => storage.setItem(managementKey(computerId), JSON.stringify(access)),
        read,
        computers,
        lastComputer: (now) => computers(now)[0]?.computerId ?? null,
        name,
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
