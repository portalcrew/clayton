import {
    type ClaytonApi,
    ClaytonApiError,
    connectViewer,
    createClaytonApi,
    importTerminalKey,
    type ProgramStatus,
    parseSharingGrant,
    type TerminalSize,
    type ViewerClosure,
    type ViewerConnection,
} from "@clayton/client";
import { computerIdFromLink } from "@clayton/test-support";

/** A browser-equivalent viewer: it redeems the link, then opens the encrypted channel with the production client. */
export interface TestViewer {
    readonly connection: ViewerConnection;
    readonly api: ClaytonApi;
    readonly deviceCredential: string;
    readonly screen: () => string;
    /** The terminal size the host last announced to this viewer. */
    readonly size: () => TerminalSize | null;
    /** Every program status the host sent, in order. */
    readonly programStatuses: () => readonly ProgramStatus[];
    readonly waitForProgramStatus: (matches: (status: ProgramStatus) => boolean) => Promise<ProgramStatus>;
    readonly waitForScreen: (pattern: RegExp) => Promise<void>;
    readonly closed: Promise<ViewerClosure>;
}

/** A device that redeemed a sharing link, without opening a terminal channel. */
export interface JoinedDevice {
    /** Whether the relay would still let this device open the terminal. */
    readonly canConnect: () => Promise<boolean>;
}

export async function joinDevice(link: URL): Promise<JoinedDevice> {
    const grant = parseSharingGrant(link.hash);
    if (grant === null) {
        throw new Error(`No sharing grant in ${link.href}`);
    }
    const computerId = computerIdFromLink(link);
    const api = createClaytonApi(link.origin, fetch);
    const { deviceCredential } = await api.joinDevice(
        computerId,
        { ticket: grant.ticket },
        AbortSignal.timeout(10_000),
    );
    return {
        canConnect: () =>
            api.createConnectionTicket(computerId, deviceCredential, AbortSignal.timeout(10_000)).then(
                () => true,
                (error: unknown) => {
                    if (error instanceof ClaytonApiError && error.code === "access_ended") {
                        return false;
                    }
                    throw error;
                },
            ),
    };
}

export async function joinAsViewer(
    link: URL,
    size: TerminalSize = { cols: 80, rows: 24 },
    options: { readonly passive?: boolean; readonly followProgramStatus?: boolean } = {},
): Promise<TestViewer> {
    const grant = parseSharingGrant(link.hash);
    const computerId = computerIdFromLink(link);
    if (grant === null) {
        throw new Error(`No sharing grant in ${link.href}`);
    }
    const api = createClaytonApi(link.origin, fetch);
    const device = await api.joinDevice(computerId, { ticket: grant.ticket }, AbortSignal.timeout(10_000));
    return await connectAsDevice(link, device.deviceCredential, grant.encryptionSecret, size, options);
}

async function connectAsDevice(
    link: URL,
    deviceCredential: string,
    encryptionSecret: string,
    size: TerminalSize,
    options: { readonly passive?: boolean; readonly followProgramStatus?: boolean },
): Promise<TestViewer> {
    const computerId = computerIdFromLink(link);
    const api = createClaytonApi(link.origin, fetch);
    let screen = "";
    let hostSize: TerminalSize | null = null;
    const statuses: ProgramStatus[] = [];
    const watchers = new Set<() => void>();
    const changed = () => {
        for (const watcher of watchers) {
            watcher();
        }
    };
    let resolveClosed: (closure: ViewerClosure) => void = () => undefined;
    const closed = new Promise<ViewerClosure>((resolve) => {
        resolveClosed = resolve;
    });
    const connection = await connectViewer({
        api,
        origin: link.origin,
        computerId,
        deviceCredential,
        key: await importTerminalKey(encryptionSecret, computerId),
        size,
        ...options,
        events: {
            onHostOffline: () => undefined,
            onSnapshot: (snapshot) => {
                screen += snapshot.data;
                hostSize = snapshot.size;
                changed();
            },
            onOutput: (data) => {
                screen += data;
                changed();
            },
            onResized: (resized) => {
                hostSize = resized;
            },
            onExited: () => undefined,
            onProgramStatus: (status) => {
                statuses.push(status);
                changed();
            },
            onClosed: (closure) => {
                resolveClosed(closure);
                changed();
            },
        },
        signal: new AbortController().signal,
    });
    return {
        connection,
        api,
        deviceCredential,
        screen: () => screen,
        size: () => hostSize,
        programStatuses: () => statuses,
        closed,
        waitForProgramStatus: (matches) =>
            new Promise((resolve, reject) => {
                const check = () => {
                    const found = statuses.find(matches);
                    if (found !== undefined) {
                        watchers.delete(check);
                        resolve(found);
                    }
                };
                watchers.add(check);
                void closed.then((closure) => {
                    watchers.delete(check);
                    reject(
                        new Error(`Viewer closed (${closure.kind}) before the status; got ${JSON.stringify(statuses)}`),
                    );
                });
                check();
            }),
        waitForScreen: (pattern) =>
            new Promise((resolve, reject) => {
                const check = () => {
                    if (pattern.test(screen)) {
                        watchers.delete(check);
                        resolve();
                    }
                };
                watchers.add(check);
                void closed.then((closure) => {
                    watchers.delete(check);
                    reject(new Error(`Viewer closed (${closure.kind}) before ${pattern}; screen:\n${screen}`));
                });
                check();
            }),
    };
}
