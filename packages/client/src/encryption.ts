import { decodeBase64Url, encodeBase64Url } from "./encoding.ts";
import { ClaytonError } from "./errors.ts";
import { MAX_BOX_LENGTH } from "./relay-frames.ts";

export type E2EErrorCode =
    | "e2e_invalid_secret"
    | "e2e_invalid_box"
    | "e2e_out_of_order"
    | "e2e_authentication_failed"
    | "e2e_channel_closed";

export class E2EError extends ClaytonError {
    constructor(code: E2EErrorCode, options: ErrorOptions = {}) {
        super(code, "The encrypted terminal channel could not process the message", options);
        this.name = "E2EError";
    }
}

/** The AES-256-GCM key both ends derive from the Computer's encryption secret. The relay never holds it. */
export interface TerminalKey {
    readonly computerId: string;
    readonly key: CryptoKey;
}

export async function importTerminalKey(encryptionSecret: string, computerId: string): Promise<TerminalKey> {
    const secret = decodeBase64Url(encryptionSecret);
    if (secret?.byteLength !== 32 || computerId.length === 0) {
        throw new E2EError("e2e_invalid_secret");
    }
    const material = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
        {
            name: "HKDF",
            hash: "SHA-256",
            salt: new TextEncoder().encode(computerId),
            info: new TextEncoder().encode("clayton.terminal.aes256gcm.v1"),
        },
        material,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
    );
    return { computerId, key };
}

export type ChannelRole = "host" | "viewer";

export interface SealedFrame {
    readonly seq: number;
    readonly box: string;
}

/**
 * One viewer's encrypted conversation with the host. Each direction numbers its boxes from zero; the sequence
 * number, direction, channel and Computer are authenticated, so the relay cannot reorder, replay, redirect or
 * reflect boxes without detection. Seal and open complete in call order, so callers may send results as they resolve.
 */
export interface ChannelCipher {
    readonly seal: (message: unknown) => Promise<SealedFrame>;
    readonly open: (frame: SealedFrame) => Promise<unknown>;
    readonly close: () => void;
}

const IV_BYTES = 12;
const TAG_BYTES = 16;

export function createChannelCipher(key: TerminalKey, channel: string, role: ChannelRole): ChannelCipher {
    const outgoing = role === "host" ? "host-to-viewer" : "viewer-to-host";
    const incoming = role === "host" ? "viewer-to-host" : "host-to-viewer";
    const associatedData = (direction: string, seq: number) =>
        new TextEncoder().encode(["clayton.terminal.v1", key.computerId, direction, channel, String(seq)].join("\0"));
    let nextOutgoing = 0;
    let nextIncoming = 0;
    let closed = false;
    let sealTail: Promise<unknown> = Promise.resolve();
    let openTail: Promise<unknown> = Promise.resolve();

    const seal = async (message: unknown): Promise<SealedFrame> => {
        if (closed) {
            throw new E2EError("e2e_channel_closed");
        }
        const seq = nextOutgoing;
        nextOutgoing += 1;
        const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
        const plaintext = new TextEncoder().encode(JSON.stringify(message));
        const ciphertext = new Uint8Array(
            await crypto.subtle.encrypt(
                { name: "AES-GCM", iv, additionalData: associatedData(outgoing, seq) },
                key.key,
                plaintext,
            ),
        );
        const packet = new Uint8Array(IV_BYTES + ciphertext.byteLength);
        packet.set(iv);
        packet.set(ciphertext, IV_BYTES);
        const box = encodeBase64Url(packet);
        if (box.length > MAX_BOX_LENGTH) {
            throw new E2EError("e2e_invalid_box");
        }
        return { seq, box };
    };

    const open = async ({ seq, box }: SealedFrame): Promise<unknown> => {
        if (closed) {
            throw new E2EError("e2e_channel_closed");
        }
        if (seq !== nextIncoming) {
            closed = true;
            throw new E2EError("e2e_out_of_order");
        }
        nextIncoming += 1;
        const packet = decodeBase64Url(box);
        if (packet === null || packet.byteLength < IV_BYTES + TAG_BYTES) {
            closed = true;
            throw new E2EError("e2e_invalid_box");
        }
        let plaintext: Uint8Array;
        try {
            plaintext = new Uint8Array(
                await crypto.subtle.decrypt(
                    {
                        name: "AES-GCM",
                        iv: packet.subarray(0, IV_BYTES),
                        additionalData: associatedData(incoming, seq),
                    },
                    key.key,
                    packet.subarray(IV_BYTES),
                ),
            );
        } catch (cause) {
            closed = true;
            throw new E2EError("e2e_authentication_failed", { cause });
        }
        try {
            const decoded: unknown = JSON.parse(
                new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(plaintext),
            );
            return decoded;
        } catch (cause) {
            closed = true;
            throw new E2EError("e2e_invalid_box", { cause });
        }
    };

    return {
        // Chaining keeps completion order equal to call order even though WebCrypto is asynchronous.
        seal: (message) => {
            const result = sealTail.then(() => seal(message));
            sealTail = result.catch(() => undefined);
            return result;
        },
        open: (frame) => {
            const result = openTail.then(() => open(frame));
            openTail = result.catch(() => undefined);
            return result;
        },
        close: () => {
            closed = true;
        },
    };
}
