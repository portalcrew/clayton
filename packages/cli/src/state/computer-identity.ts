import {
    ClaytonApiError,
    ClaytonError,
    createClaytonApi,
    generateEncryptionSecret,
    generateSecret,
} from "@clayton/client";
import type { ComputerIdentity, IdentityStore } from "./identity-store.ts";

/**
 * Returns this installation's identity for a relay, registering a new Computer the first time it is used, and
 * finishing a revocation an earlier run was interrupted in. When another `clayton share` registers at the same moment,
 * both use whichever identity was stored first; the other Computer has issued no link and admitted no device, so
 * nothing can reach it.
 */
export async function ensureIdentity(
    identities: IdentityStore,
    relayOrigin: string,
    signal: AbortSignal,
): Promise<ComputerIdentity> {
    const existing = await identities.read(relayOrigin);
    if (existing !== null) {
        if (existing.pendingRevocation !== undefined) {
            return await revoke(identities, existing, signal);
        }
        return existing.pendingRotation === undefined ? existing : await rotateCredential(identities, existing, signal);
    }
    const created = await createClaytonApi(relayOrigin, fetch).createComputer(signal);
    return await identities.create(newIdentity(relayOrigin, created.computerId, created.computerCredential));
}

/**
 * Replaces the Computer credential with a new one, so a copy of the old one stops working. The successor is saved
 * before the relay is asked, and asking again after an interruption finishes the same rotation. A relay that predates
 * rotation keeps the credential as it is.
 */
export async function rotateCredential(
    identities: IdentityStore,
    identity: ComputerIdentity,
    signal: AbortSignal,
): Promise<ComputerIdentity> {
    const successor = identity.pendingRotation?.computerCredential ?? generateSecret("computerCredential");
    if (identity.pendingRotation === undefined) {
        await identities.replace({ ...identity, pendingRotation: { computerCredential: successor } });
    }
    const { pendingRotation: _finished, ...settled } = identity;
    try {
        await createClaytonApi(identity.relayOrigin, fetch).rotateComputerCredential(
            identity.computerId,
            identity.computerCredential,
            successor,
            signal,
        );
    } catch (error) {
        if (error instanceof ClaytonApiError && error.code === "operation_not_found") {
            await identities.replace(settled);
            return settled;
        }
        throw error;
    }
    const rotated: ComputerIdentity = { ...settled, computerCredential: successor };
    await identities.replace(rotated);
    return rotated;
}

/** Whether the relay locked this Computer because a replaced credential was used: its identity is worthless now. */
export function isCredentialReused(error: unknown): boolean {
    return error instanceof ClaytonApiError && error.code === "credential_reused";
}

/**
 * Replaces the Computer credential and encryption secret on every relay this installation has shared through, ending
 * every device and sharing link. Returns how many relays were revoked. Every relay is attempted even if one fails.
 */
export async function revokeAllAccess(identities: IdentityStore, signal: AbortSignal): Promise<number> {
    const stored = await identities.list();
    const results = await Promise.allSettled(
        stored.map(async (identity) => {
            try {
                // A rotation in progress is finished first: presenting the credential it replaced would be reuse.
                const current =
                    identity.pendingRotation === undefined
                        ? identity
                        : await rotateCredential(identities, identity, signal);
                await revoke(identities, current, signal);
            } catch (error) {
                if (!isCredentialReused(error)) {
                    throw error;
                }
                // The relay already ended every access when it locked the Computer; nothing is left to revoke there.
                await identities.remove(identity.relayOrigin);
            }
        }),
    );
    const failures = results.flatMap((result, index) =>
        result.status === "rejected" ? [{ relayOrigin: stored[index]?.relayOrigin, cause: result.reason }] : [],
    );
    if (failures.length > 0) {
        throw new ClaytonError(
            "revocation_incomplete",
            `Could not revoke access on ${failures.map((failure) => failure.relayOrigin).join(", ")}. Run the command again.`,
            { cause: failures[0]?.cause },
        );
    }
    return stored.length;
}

/**
 * Revokes all access on one relay so that an interruption at any point can be finished by running it again: the next
 * credential is saved before the relay is asked, and a relay that already switched to it is recognized.
 */
async function revoke(
    identities: IdentityStore,
    identity: ComputerIdentity,
    signal: AbortSignal,
): Promise<ComputerIdentity> {
    const pending = identity.pendingRevocation ?? {
        computerCredential: generateSecret("computerCredential"),
        encryptionSecret: generateEncryptionSecret(),
    };
    if (identity.pendingRevocation === undefined) {
        await identities.replace({ ...identity, pendingRevocation: pending });
    }
    const api = createClaytonApi(identity.relayOrigin, fetch);
    let computerCredential: string;
    try {
        // A relay that predates successors answers with a credential of its own; that one is kept.
        ({ computerCredential } = await api.revokeAllAccess(
            identity.computerId,
            identity.computerCredential,
            { successor: pending.computerCredential },
            signal,
        ));
    } catch (error) {
        if (!(error instanceof ClaytonApiError && error.code === "unauthorized")) {
            throw error;
        }
        // The relay may already have switched to the successor before this process could save that it did.
        await api.listDevices(identity.computerId, pending.computerCredential, signal);
        computerCredential = pending.computerCredential;
    }
    const revoked: ComputerIdentity = {
        version: 1,
        relayOrigin: identity.relayOrigin,
        computerId: identity.computerId,
        computerCredential,
        encryptionSecret: pending.encryptionSecret,
    };
    await identities.replace(revoked);
    return revoked;
}

function newIdentity(relayOrigin: string, computerId: string, computerCredential: string): ComputerIdentity {
    return { version: 1, relayOrigin, computerId, computerCredential, encryptionSecret: generateEncryptionSecret() };
}
