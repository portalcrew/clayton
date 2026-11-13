import { base64urlnopad } from "@scure/base";

export function encodeBase64Url(bytes: Uint8Array): string {
    return base64urlnopad.encode(bytes);
}

/** Decodes canonical unpadded base64url, or returns null for any other representation. */
export function decodeBase64Url(encoded: string): Uint8Array<ArrayBuffer> | null {
    if (!/^[A-Za-z0-9_-]*$/u.test(encoded)) {
        return null;
    }
    let bytes: Uint8Array<ArrayBuffer>;
    try {
        bytes = new Uint8Array(base64urlnopad.decode(encoded));
    } catch {
        return null;
    }
    return base64urlnopad.encode(bytes) === encoded ? bytes : null;
}

export function randomBase64Url(byteLength: number): string {
    return encodeBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

/** Lowercase hexadecimal SHA-256 of a UTF-8 string. Servers persist credential digests, never credentials. */
export async function sha256Hex(value: string): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
