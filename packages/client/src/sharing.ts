import * as v from "valibot";
import { encryptionSecretSchema, identifierSchema, secretSchema } from "./identifiers.ts";

/** A Computer is named by a random identifier. */
export const computerIdSchema = identifierSchema;

/** How long a device that joins through a sharing link keeps access. */
export const ACCESS_TERMS = {
    "1h": 60 * 60,
    "1d": 24 * 60 * 60,
    "7d": 7 * 24 * 60 * 60,
    "30d": 30 * 24 * 60 * 60,
} as const;

export type AccessTerm = keyof typeof ACCESS_TERMS;

export const DEFAULT_ACCESS_TERM: AccessTerm = "1d";

export const accessTermSchema = v.picklist(["1h", "1d", "7d", "30d"]);

/** A sharing link admits one device, once, within this window. */
export const SHARING_LINK_LIFETIME_SECONDS = 10 * 60;

/** The browser path a sharing link opens. The fragment carries the grant and is never sent to any server. */
function terminalPath(computerId: string): string {
    return `/terminal/${encodeURIComponent(computerId)}`;
}

interface SharingGrant {
    readonly ticket: string;
    readonly encryptionSecret: string;
}

export function sharingLink(appOrigin: string, computerId: string, grant: SharingGrant): string {
    return linkWithGrant(appOrigin, terminalPath(computerId), grant);
}

export function managementLink(appOrigin: string, computerId: string, grant: SharingGrant): string {
    return linkWithGrant(appOrigin, `/computer/${encodeURIComponent(computerId)}`, grant);
}

function linkWithGrant(appOrigin: string, path: string, grant: SharingGrant): string {
    const fragment = new URLSearchParams({ ticket: grant.ticket, key: grant.encryptionSecret });
    return `${new URL(path, appOrigin).href}#${fragment.toString()}`;
}

const grantSchema = v.object({
    ticket: secretSchema("sharingTicket"),
    key: encryptionSecretSchema,
});

/** Reads a sharing grant from a URL fragment, or returns null when the fragment holds no valid grant. */
export function parseSharingGrant(fragment: string): SharingGrant | null {
    const parameters = new URLSearchParams(fragment.startsWith("#") ? fragment.slice(1) : fragment);
    const parsed = v.safeParse(grantSchema, { ticket: parameters.get("ticket"), key: parameters.get("key") });
    return parsed.success ? { ticket: parsed.output.ticket, encryptionSecret: parsed.output.key } : null;
}
