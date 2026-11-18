import { ClaytonError, computerIdSchema, parseSharingGrant } from "@clayton/client";
import * as v from "valibot";

/** A sharing link, as the person pasted it: the full URL, including the fragment after `#`. */
export function parseLink(
    value: string,
    scope: "computer" | "terminal" = "terminal",
): {
    readonly origin: string;
    readonly computerId: string;
    readonly ticket: string;
    readonly encryptionSecret: string;
} {
    let url: URL;
    try {
        url = new URL(value);
    } catch (cause) {
        throw new ClaytonError("invalid_link", "The sharing link is not a URL.", { cause });
    }
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
        throw new ClaytonError("invalid_link", "A sharing link must use https.");
    }
    if (url.username !== "" || url.password !== "") {
        throw new ClaytonError("invalid_link", "A sharing link never contains credentials.");
    }
    const match = /^\/(computer|terminal)\/([^/]+)$/u.exec(url.pathname);
    const computerId = v.safeParse(computerIdSchema, decodeURIComponent(match?.[2] ?? ""));
    const grant = parseSharingGrant(url.hash);
    if (match?.[1] !== scope || !computerId.success || grant === null) {
        throw new ClaytonError("invalid_link", "This is not a Clayton sharing link.");
    }
    return {
        origin: url.origin,
        computerId: computerId.output,
        ticket: grant.ticket,
        encryptionSecret: grant.encryptionSecret,
    };
}
