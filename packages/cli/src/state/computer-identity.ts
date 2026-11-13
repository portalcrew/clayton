import { createClaytonApi, generateEncryptionSecret } from "@clayton/client";
import type { ComputerIdentity, IdentityStore } from "./identity-store.ts";

/** Returns this installation's identity for a relay, registering a new Computer the first time it is used. */
export async function ensureIdentity(
    identities: IdentityStore,
    relayOrigin: string,
    signal: AbortSignal,
): Promise<ComputerIdentity> {
    const existing = await identities.read();
    if (existing !== null && existing.relayOrigin === relayOrigin) {
        return existing;
    }
    const created = await createClaytonApi(relayOrigin, fetch).createComputer(signal);
    const identity = newIdentity(relayOrigin, created.computerId, created.computerCredential);
    await identities.write(identity);
    return identity;
}

/**
 * Replaces the Computer credential and encryption secret, ending every device and sharing link. Returns false when
 * this installation has never shared a terminal.
 */
export async function revokeAllAccess(identities: IdentityStore, signal: AbortSignal): Promise<boolean> {
    const identity = await identities.read();
    if (identity === null) {
        return false;
    }
    const api = createClaytonApi(identity.relayOrigin, fetch);
    const { computerCredential } = await api.revokeAllAccess(identity.computerId, identity.computerCredential, signal);
    await identities.write(newIdentity(identity.relayOrigin, identity.computerId, computerCredential));
    return true;
}

function newIdentity(relayOrigin: string, computerId: string, computerCredential: string): ComputerIdentity {
    return { version: 1, relayOrigin, computerId, computerCredential, encryptionSecret: generateEncryptionSecret() };
}
