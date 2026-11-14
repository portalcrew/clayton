import { type ClaytonApi, createClaytonApi, type Fetch } from "@clayton/client";
import type { Clipboard } from "../services/clipboard.ts";
import type { DeviceAccessStorage } from "../services/device-access-storage.ts";
import type { PageLocation } from "../services/page-location.ts";

/** The application's production ports, created once per page and shared by every screen. */
export interface ClaytonApplication {
    readonly origin: string;
    readonly api: ClaytonApi;
    readonly deviceAccess: DeviceAccessStorage;
    readonly location: PageLocation;
    readonly clipboard: Clipboard;
    /** How this browser describes itself to the devices list, such as "Mac · Chrome". */
    readonly deviceLabel: string;
    /** Touch screens open the compose box by default: their keyboards type poorly into a terminal. */
    readonly prefersComposer: boolean;
}

export function createClaytonApplication(options: {
    readonly origin: string;
    readonly fetch: Fetch;
    readonly deviceAccess: DeviceAccessStorage;
    readonly location: PageLocation;
    readonly clipboard: Clipboard;
    readonly deviceLabel: string;
    readonly prefersComposer: boolean;
}): ClaytonApplication {
    return {
        origin: options.origin,
        api: createClaytonApi(options.origin, options.fetch),
        deviceAccess: options.deviceAccess,
        location: options.location,
        clipboard: options.clipboard,
        deviceLabel: options.deviceLabel,
        prefersComposer: options.prefersComposer,
    };
}
