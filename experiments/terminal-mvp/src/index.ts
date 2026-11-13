export { HostRelay } from "./host-relay";

const ROUTE = /^\/api\/hosts\/([A-Za-z0-9_-]{1,64})\/(agent|viewer)$/;

const encoder = new TextEncoder();

async function tokenMatches(presented: string, expected: string): Promise<boolean> {
    // Hash both sides so the comparison is constant-time regardless of length.
    const [a, b] = await Promise.all([
        crypto.subtle.digest("SHA-256", encoder.encode(presented)),
        crypto.subtle.digest("SHA-256", encoder.encode(expected)),
    ]);
    return crypto.subtle.timingSafeEqual(a, b);
}

function presentedToken(request: Request, url: URL): string | null {
    const header = request.headers.get("Authorization");
    if (header?.startsWith("Bearer ")) return header.slice("Bearer ".length);
    // Browsers cannot set headers on WebSocket requests, so viewers pass it in the query.
    return url.searchParams.get("token");
}

export default {
    async fetch(request, env): Promise<Response> {
        const url = new URL(request.url);
        const match = ROUTE.exec(url.pathname);
        if (!match) return new Response("not found", { status: 404 });

        if (!env.CLAYTON_TOKEN) return new Response("server is missing CLAYTON_TOKEN", { status: 500 });
        const token = presentedToken(request, url);
        if (token === null || !(await tokenMatches(token, env.CLAYTON_TOKEN))) {
            return new Response("unauthorized", { status: 401 });
        }

        const hostId = match[1] as string;
        const relay = env.HOST_RELAY.get(env.HOST_RELAY.idFromName(hostId));
        return relay.fetch(request);
    },
} satisfies ExportedHandler<Env>;
