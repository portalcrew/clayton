import { ClaytonError, type DeviceSummary } from "@clayton/client";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { ClaytonApplication } from "../clayton-application.ts";

export type DeviceList =
    | { readonly kind: "loading" }
    | { readonly kind: "failed" }
    | { readonly kind: "ready"; readonly devices: readonly DeviceSummary[] };

/** One disconnection at a time, confirmed before it happens. */
export type Disconnection =
    | { readonly kind: "idle" }
    | { readonly kind: "confirming"; readonly device: DeviceSummary }
    | { readonly kind: "disconnecting"; readonly device: DeviceSummary }
    | { readonly kind: "failed"; readonly device: DeviceSummary };

interface DevicesState {
    readonly scope: "terminal" | "computer";
    readonly list: DeviceList;
    readonly disconnection: Disconnection;
    /** The outcome of the last disconnection, for people using assistive technology and everyone else. */
    readonly notice: string | null;
    readonly load: () => void;
    readonly askToDisconnect: (device: DeviceSummary) => void;
    readonly cancelDisconnection: () => void;
    readonly disconnect: () => void;
    readonly close: () => void;
}

export type DevicesStore = StoreApi<DevicesState>;

export function deviceName(device: DeviceSummary): string {
    return device.label ?? "Unknown browser";
}

/**
 * Lists devices that can use the terminal or computer workspace and disconnects them. Any device with access may disconnect any
 * other, or leave itself; when this device leaves, `onOwnAccessEnded` hands the page back to its owner.
 */
export function createDevicesStore(
    application: ClaytonApplication,
    computerId: string,
    onOwnAccessEnded: () => void,
    scope: DevicesState["scope"] = "terminal",
): DevicesStore {
    const readAccess = scope === "computer" ? application.deviceAccess.readManagement : application.deviceAccess.read;
    const lifetime = new AbortController();

    return createStore<DevicesState>()((set, get) => {
        const credential = () => readAccess(computerId)?.deviceCredential ?? null;

        const refuse = (error: unknown): boolean => {
            if (error instanceof ClaytonError && (error.code === "access_ended" || error.code === "unauthorized")) {
                onOwnAccessEnded();
                return true;
            }
            return false;
        };

        const load = async () => {
            const current = credential();
            if (current === null) {
                onOwnAccessEnded();
                return;
            }
            try {
                const devices = await application.api.listDevices(computerId, current, lifetime.signal);
                if (!lifetime.signal.aborted) {
                    set({ list: { kind: "ready", devices } });
                }
            } catch (error) {
                if (lifetime.signal.aborted || refuse(error)) {
                    return;
                }
                set({ list: { kind: "failed" } });
            }
        };

        return {
            scope,
            list: { kind: "loading" },
            disconnection: { kind: "idle" },
            notice: null,
            load: () => {
                set({ list: { kind: "loading" } });
                void load();
            },
            askToDisconnect: (device) => set({ disconnection: { kind: "confirming", device }, notice: null }),
            cancelDisconnection: () => set({ disconnection: { kind: "idle" } }),
            disconnect: () => {
                const disconnection = get().disconnection;
                const current = credential();
                if ((disconnection.kind !== "confirming" && disconnection.kind !== "failed") || current === null) {
                    return;
                }
                const { device } = disconnection;
                set({ disconnection: { kind: "disconnecting", device } });
                application.api.endDevice(computerId, current, device.id, lifetime.signal).then(
                    () => {
                        if (lifetime.signal.aborted) {
                            return;
                        }
                        if (device.current) {
                            onOwnAccessEnded();
                            return;
                        }
                        set({
                            disconnection: { kind: "idle" },
                            notice: `${deviceName(device)} can no longer ${scope === "computer" ? "access this computer workspace" : "use this terminal"}.`,
                        });
                        void load();
                    },
                    (error: unknown) => {
                        if (lifetime.signal.aborted || refuse(error)) {
                            return;
                        }
                        set({ disconnection: { kind: "failed", device } });
                    },
                );
            },
            close: () => lifetime.abort(),
        };
    });
}
