import { type ClaytonApi, createClaytonApi, type Fetch } from "@clayton/client";
import type { DeviceAccessStorage } from "../services/device-access-storage.ts";
import type { PageLocation } from "../services/page-location.ts";

/** The application's production ports, created once per page and shared by every screen. */
export interface ClaytonApplication {
    readonly origin: string;
    readonly api: ClaytonApi;
    readonly deviceAccess: DeviceAccessStorage;
    readonly location: PageLocation;
}

export function createClaytonApplication(options: {
    readonly origin: string;
    readonly fetch: Fetch;
    readonly deviceAccess: DeviceAccessStorage;
    readonly location: PageLocation;
}): ClaytonApplication {
    return {
        origin: options.origin,
        api: createClaytonApi(options.origin, options.fetch),
        deviceAccess: options.deviceAccess,
        location: options.location,
    };
}
