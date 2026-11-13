import * as v from "valibot";
import { randomBase64Url } from "./encoding.ts";

/**
 * Secrets carry a recognizable prefix so leaked values are easy to spot in logs and by secret scanners. Each kind is
 * 32 random bytes; identifiers are 16 random bytes. Both are canonical unpadded base64url.
 */
const SECRET_PREFIXES = {
    computerCredential: "clayton_computer_v1_",
    deviceCredential: "clayton_device_v1_",
    sharingTicket: "clayton_share_v1_",
    connectionTicket: "clayton_connect_v1_",
} as const;

export type SecretKind = keyof typeof SECRET_PREFIXES;

const SECRET_BODY = /^[A-Za-z0-9_-]{43}$/u;
const IDENTIFIER = /^[A-Za-z0-9_-]{22}$/u;

export function generateSecret(kind: SecretKind): string {
    return `${SECRET_PREFIXES[kind]}${randomBase64Url(32)}`;
}

export function secretSchema(kind: SecretKind) {
    const prefix = SECRET_PREFIXES[kind];
    return v.pipe(
        v.string(),
        v.check((value) => value.startsWith(prefix) && SECRET_BODY.test(value.slice(prefix.length)), `invalid ${kind}`),
    );
}

/** A 16-byte random identifier: a Computer, a device, or one viewer's encrypted channel. */
export function generateIdentifier(): string {
    return randomBase64Url(16);
}

export const identifierSchema = v.pipe(v.string(), v.regex(IDENTIFIER, "invalid identifier"));

/** The 32-byte terminal encryption secret. It travels only in URL fragments and local files, never to the relay. */
export const encryptionSecretSchema = v.pipe(v.string(), v.regex(SECRET_BODY, "invalid encryption secret"));

export function generateEncryptionSecret(): string {
    return randomBase64Url(32);
}
