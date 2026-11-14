import { type ClaytonApi, createClaytonApi, webSocketUrl } from "@clayton/client";
import WebSocket from "ws";

export interface RegisteredComputer {
    readonly api: ClaytonApi;
    readonly computerId: string;
    readonly computerCredential: string;
}

export async function registerComputer(origin: string): Promise<RegisteredComputer> {
    const api = createClaytonApi(origin, fetch);
    const created = await api.createComputer(AbortSignal.timeout(10_000));
    return { api, ...created };
}

/** Joins a device through a fresh sharing link and returns its credential. */
export async function joinDevice(computer: RegisteredComputer): Promise<string> {
    const { ticket } = await computer.api.createSharingLink(
        computer.computerId,
        computer.computerCredential,
        { term: "1h" },
        AbortSignal.timeout(10_000),
    );
    const device = await computer.api.joinDevice(computer.computerId, { ticket }, AbortSignal.timeout(10_000));
    return device.deviceCredential;
}

export type SocketOutcome =
    | { readonly kind: "opened"; readonly socket: WebSocket; readonly firstMessage: Promise<string> }
    | { readonly kind: "refused"; readonly status: number };

/** Opens a WebSocket to the relay and reports whether the upgrade was accepted. */
export function openSocket(
    origin: string,
    path: string,
    options: { readonly query?: Readonly<Record<string, string>>; readonly headers?: Readonly<Record<string, string>> },
): Promise<SocketOutcome> {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(webSocketUrl(origin, path, options.query), { headers: { ...options.headers } });
        const firstMessage = new Promise<string>((resolveMessage) => {
            socket.once("message", (data) => resolveMessage(data.toString()));
        });
        socket.once("open", () => resolve({ kind: "opened", socket, firstMessage }));
        socket.once("unexpected-response", (_request, response) => {
            resolve({ kind: "refused", status: response.statusCode ?? 0 });
            socket.terminate();
        });
        socket.once("error", reject);
    });
}
