import { DurableObject } from "cloudflare:workers";
import type { RelayBindings } from "../contracts/bindings.ts";
import { createRelayRoutes } from "./http/routes.ts";
import { openRelayDatabase } from "./infra/database.ts";
import { AccessService } from "./service/access-service.ts";
import { RelayService } from "./service/relay-service.ts";
import { createAccessStorage } from "./storage/access-storage.ts";

/** One Computer's access records and live terminal relay. Addressed by `idFromName(computerId)`. */
export class TerminalRelay extends DurableObject<RelayBindings> {
    readonly #access: AccessService;
    readonly #relay: RelayService;
    readonly #routes: ReturnType<typeof createRelayRoutes>;

    constructor(ctx: DurableObjectState, env: RelayBindings) {
        super(ctx, env);
        const now = () => Date.now();
        this.#access = new AccessService(createAccessStorage(openRelayDatabase(ctx.storage), ctx.storage), now);
        this.#relay = new RelayService(ctx, now, hostSilenceLimit(env));
        this.#routes = createRelayRoutes({ access: this.#access, relay: this.#relay });
    }

    /** Records a new Computer. Only the Worker's creation route calls this, with a freshly generated identity. */
    initialize(computerId: string, credentialHash: string): void {
        this.#access.initialize(computerId, credentialHash);
    }

    override async fetch(request: Request): Promise<Response> {
        return await this.#routes.fetch(request);
    }

    override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
        this.#relay.receive(socket, message);
    }

    override webSocketClose(socket: WebSocket, code: number): void {
        this.#relay.closed(socket, { kind: "socket_closed", code });
        // Complete the closing handshake so the peer does not wait for its close timeout.
        try {
            socket.close(code === 1005 || code === 1006 ? 1000 : code);
        } catch {
            // The socket is already closed.
        }
    }

    override webSocketError(socket: WebSocket): void {
        this.#relay.closed(socket, { kind: "socket_error" });
    }

    override async alarm(): Promise<void> {
        await this.#relay.checkConnections();
    }
}

/** Production allows 35 seconds, nearly two missed 20-second heartbeats; tests may configure a shorter limit. */
function hostSilenceLimit(env: RelayBindings): number {
    const configured = Number(env.HOST_SILENCE_LIMIT_MILLISECONDS ?? "");
    return Number.isInteger(configured) && configured > 0 ? configured : 35_000;
}
