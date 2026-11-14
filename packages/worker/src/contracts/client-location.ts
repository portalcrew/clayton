import * as v from "valibot";

/**
 * The Worker forwards where Cloudflare located a request to the relay in this header, replacing any value the client
 * sent. It carries a city and country, never an IP address.
 */
export const CLIENT_LOCATION_HEADER = "clayton-client-location";

const clientLocationSchema = v.object({
    city: v.nullable(v.pipe(v.string(), v.regex(/^[^\p{C}]{1,80}$/u))),
    country: v.pipe(v.string(), v.regex(/^[A-Z]{2}$/u)),
});
export type ClientLocation = v.InferOutput<typeof clientLocationSchema>;

/** Reads Cloudflare's location for a request, or null when the platform did not provide a valid one. */
export function locateRequest(request: Request): ClientLocation | null {
    const cf: unknown = Reflect.get(request, "cf");
    if (typeof cf !== "object" || cf === null) {
        return null;
    }
    const parsed = v.safeParse(clientLocationSchema, {
        city: typeof Reflect.get(cf, "city") === "string" ? Reflect.get(cf, "city") : null,
        country: Reflect.get(cf, "country"),
    });
    return parsed.success ? parsed.output : null;
}

export function encodeClientLocation(location: ClientLocation | null): string {
    return encodeURIComponent(JSON.stringify(location));
}

/** Decodes the Worker-set header. Untrusted until validated, like every value crossing a boundary. */
export function decodeClientLocation(header: string | null): ClientLocation | null {
    if (header === null) {
        return null;
    }
    try {
        const parsed = v.safeParse(v.nullable(clientLocationSchema), JSON.parse(decodeURIComponent(header)));
        return parsed.success ? parsed.output : null;
    } catch {
        return null;
    }
}
