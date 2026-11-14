import { ClaytonError, createClaytonApi, generateEncryptionSecret } from "@clayton/client";
import type { ComputerIdentity, IdentityStore } from "./identity-store.ts";

/**
 * Returns this installation's identity for a relay, registering a new Computer the first time it is used. When another
 * `clayton share` registers at the same moment, both use whichever identity was stored first; the other Computer has
 * issued no link and admitted no device, so nothing can reach it.
 */
export async function ensureIdentity(
    identities: IdentityStore,
    relayOrigin: string,
    signal: AbortSignal,
): Promise<ComputerIdentity> {
    const existing = await identities.read(relayOrigin);
    if (existing !== null) {
        return existing;
    }
    const created = await createClaytonApi(relayOrigin, fetch).createComputer(signal);
    return await identities.create(newIdentity(relayOrigin, created.computerId, created.computerCredential));
}

/**
 * Replaces the Computer credential and encryption secret on every relay this installation has shared through, ending
 * every device and sharing link. Returns how many relays were revoked. Every relay is attempted even if one fails.
 */
export async function revokeAllAccess(identities: IdentityStore, signal: AbortSignal): Promise<number> {
    const stored = await identities.list();
    const results = await Promise.allSettled(
        stored.map(async (identity) => {
            const api = createClaytonApi(identity.relayOrigin, fetch);
            const { computerCredential } = await api.revokeAllAccess(
                identity.computerId,
                identity.computerCredential,
                signal,
            );
            await identities.replace(newIdentity(identity.relayOrigin, identity.computerId, computerCredential));
        }),
    );
    const failed = stored.filter((_identity, index) => results[index]?.status === "rejected");
    if (failed.length > 0) {
        const cause = results.find((result) => result.status === "rejected")?.reason;
        throw new ClaytonError(
            "revocation_incomplete",
            `Could not revoke access on ${failed.map((identity) => identity.relayOrigin).join(", ")}. Run the command again.`,
            { cause },
        );
    }
    return stored.length;
}

function newIdentity(relayOrigin: string, computerId: string, computerCredential: string): ComputerIdentity {
    return { version: 1, relayOrigin, computerId, computerCredential, encryptionSecret: generateEncryptionSecret() };
}
