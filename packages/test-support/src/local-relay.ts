import { join } from "node:path";
import { createTestHarness } from "wrangler";

export interface LocalRelay {
    /** The Worker's HTTP origin on loopback, for the CLI, Node viewers and browsers. */
    readonly origin: string;
    readonly close: () => Promise<void>;
}

const workerEntry = join(import.meta.dirname, "../../worker/src/index.ts");
const builtWorkerConfig = join(import.meta.dirname, "../../../dist/clayton_local/wrangler.json");

/**
 * Runs the production Worker and Durable Object in a local workerd with fresh, isolated storage. No Cloudflare
 * account or production credential is involved.
 */
export async function startLocalRelay(
    options: {
        readonly appOrigin?: string;
        readonly built?: boolean;
        /** How long a silent host may stay connected; production uses the Worker's default. */
        readonly hostSilenceMilliseconds?: number;
        /** How long the one-hour access term lasts; production grants a full hour. */
        readonly hourAccessTermSeconds?: number;
    } = {},
): Promise<LocalRelay> {
    const appOrigin = options.appOrigin ?? "http://localhost:5173";
    const silence =
        options.hostSilenceMilliseconds === undefined
            ? {}
            : { HOST_SILENCE_LIMIT_MILLISECONDS: String(options.hostSilenceMilliseconds) };
    const hourTerm =
        options.hourAccessTermSeconds === undefined
            ? {}
            : { HOUR_ACCESS_TERM_SECONDS: String(options.hourAccessTermSeconds) };
    // The built application serves Clayton Web from the same Worker; source mode runs only the API.
    if (options.built === true) {
        const harness = createTestHarness({
            workers: [{ configPath: builtWorkerConfig, vars: { APP_ORIGIN: appOrigin, ...silence, ...hourTerm } }],
        });
        const { url } = await harness.listen();
        return { origin: url.origin, close: () => harness.close() };
    }
    const harness = createTestHarness({
        workers: [
            {
                config: {
                    name: "clayton-test",
                    main: workerEntry,
                    compatibility_date: "2026-09-07",
                    compatibility_flags: ["enable_request_signal", "nodejs_compat_do_not_populate_process_env"],
                    vars: { APP_ORIGIN: appOrigin, ...silence, ...hourTerm },
                    ratelimits: [
                        {
                            name: "COMPUTER_CREATION_LIMITER",
                            namespace_id: "201001",
                            simple: { limit: 1000, period: 60 },
                        },
                    ],
                    durable_objects: { bindings: [{ name: "TERMINAL_RELAY", class_name: "TerminalRelay" }] },
                    migrations: [{ tag: "v1-terminal-relay", new_sqlite_classes: ["TerminalRelay"] }],
                },
            },
        ],
    });
    const { url } = await harness.listen();
    return { origin: url.origin, close: () => harness.close() };
}
