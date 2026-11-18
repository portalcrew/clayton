import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Buffer } from "buffer/index.js";

export { Buffer };

export function createHash(algorithm: string) {
    if (algorithm !== "sha256") {
        throw new Error("Orca browser history only supports SHA-256.");
    }
    const hash = sha256.create();
    return {
        update(bytes: Uint8Array | string) {
            hash.update(typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes);
            return this;
        },
        digest(encoding: string) {
            const bytes = hash.digest();
            if (encoding === "hex") {
                return bytesToHex(bytes);
            }
            if (encoding === "base64url") {
                return Buffer.from(bytes)
                    .toString("base64")
                    .replaceAll("+", "-")
                    .replaceAll("/", "_")
                    .replace(/=+$/u, "");
            }
            throw new Error("Orca browser history only supports hex and base64url digests.");
        },
    };
}
