import {
    type AccessTerm,
    type ConnectionTicketResponse,
    type CreateSharingLinkResponse,
    type DeviceSummary,
    generateIdentifier,
    generateSecret,
    type JoinDeviceResponse,
    type RevocationResponse,
    SHARING_LINK_LIFETIME_SECONDS,
    sha256Hex,
} from "@clayton/client";
import type { ClientLocation } from "../../contracts/client-location.ts";
import { RelayError } from "../../contracts/relay-error.ts";
import type { AccessStorage } from "../storage/access-storage.ts";

const CONNECTION_TICKET_LIFETIME_MILLISECONDS = 60_000;

/** Thrown inside a transaction when a replaced Computer credential is presented; the lockout commits after it. */
class CredentialReuse extends Error {}

/** Who is asking: the Computer itself, or a device that holds access now. */
type Actor =
    | { readonly kind: "computer" }
    | { readonly kind: "device"; readonly deviceId: string; readonly accessExpiresAt: number };

/** A device admitted for one viewer socket. */
export interface AdmittedViewer {
    readonly deviceId: string;
    readonly accessExpiresAt: number;
}

/**
 * Decides who may do what for one Computer.
 *
 * - The Computer credential and every device with access may share links, list devices and disconnect any device.
 * - Only the Computer credential may revoke all access.
 * - A sharing link admits one device, once. A link shared by a device stops working when that device's access ends,
 *   and never grants access beyond the sharer's own: a device cannot extend its access by adding another.
 * - A device credential buys short-lived, single-use connection tickets for viewer sockets.
 *
 * - The host rotates the Computer credential. Presenting a credential a rotation replaced means two parties hold it,
 *   and the relay cannot tell which is the owner, so it ends every access and locks the Computer for good.
 *
 * Every check runs synchronously in the same transaction as the change it authorizes, after all digests are
 * computed, so a revocation or disconnection cannot interleave.
 */
export class AccessService {
    readonly #storage: AccessStorage;
    readonly #now: () => number;
    readonly #termSeconds: (term: AccessTerm) => number;

    constructor(storage: AccessStorage, now: () => number, termSeconds: (term: AccessTerm) => number) {
        this.#storage = storage;
        this.#now = now;
        this.#termSeconds = termSeconds;
    }

    /** Runs a transaction; when it detects credential reuse, rolls it back, locks the Computer, and reports it. */
    readonly #transaction = <T>(work: () => T): T => {
        try {
            return this.#storage.transaction(work);
        } catch (error) {
            if (!(error instanceof CredentialReuse)) {
                throw error;
            }
            const now = this.#now();
            this.#storage.transaction(() => {
                this.#storage.lockComputer(now);
                this.#storage.endAllAccess(now);
            });
            throw new RelayError("credential_reused");
        }
    };

    /** Classifies a presented digest against the Computer credential; throws for a locked Computer or reuse. */
    readonly #matchesComputerCredential = (
        stored: NonNullable<ReturnType<AccessStorage["readComputer"]>>,
        credentialHash: string,
    ): boolean => {
        if (stored.credentialReusedAt !== null) {
            throw new RelayError("credential_reused");
        }
        if (stored.previousCredentialHash !== null && credentialHash === stored.previousCredentialHash) {
            throw new CredentialReuse();
        }
        return credentialHash === stored.credentialHash;
    };

    readonly initialize = (computerId: string, credentialHash: string): void => {
        const now = this.#now();
        this.#transaction(() => {
            if (this.#storage.readComputer() !== undefined) {
                throw new RelayError("invalid_request");
            }
            this.#storage.insertComputer({ computerId, credentialHash, createdAt: now, credentialRotatedAt: now });
        });
    };

    /** Rejects requests for a Computer this object does not hold. */
    readonly requireComputer = (computerId: string): void => {
        if (this.#storage.readComputer()?.computerId !== computerId) {
            throw new RelayError("not_found");
        }
    };

    /**
     * Checks the Computer credential synchronously, so the check and the change it authorizes commit together. Every
     * digest is computed before the check: awaiting between them would let a revocation interleave.
     */
    readonly #requireComputerCredential = (credentialHash: string): void => {
        const stored = this.#storage.readComputer();
        if (stored === undefined) {
            throw new RelayError("not_found");
        }
        if (!this.#matchesComputerCredential(stored, credentialHash)) {
            throw new RelayError("unauthorized");
        }
    };

    readonly authenticateComputer = async (credential: string): Promise<void> => {
        const credentialHash = await sha256Hex(credential);
        this.#transaction(() => this.#requireComputerCredential(credentialHash));
    };

    /**
     * Replaces the Computer credential with the successor the host generated and saved. Repeating the rotation that
     * already happened succeeds, so a host that lost the response can finish it.
     */
    readonly rotateComputerCredential = async (credential: string, successor: string): Promise<number> => {
        const currentHash = await sha256Hex(credential);
        const successorHash = await sha256Hex(successor);
        const now = this.#now();
        return this.#transaction(() => {
            const stored = this.#storage.readComputer();
            if (stored === undefined) {
                throw new RelayError("not_found");
            }
            if (
                stored.credentialReusedAt === null &&
                currentHash === stored.previousCredentialHash &&
                successorHash === stored.credentialHash
            ) {
                return stored.credentialRotatedAt;
            }
            this.#requireComputerCredential(currentHash);
            if (successorHash === currentHash) {
                throw new RelayError("invalid_request");
            }
            this.#storage.rotateComputerCredential(successorHash, currentHash, now);
            return now;
        });
    };

    /** Identifies the Computer or a device with access from a credential digest. Synchronous by design. */
    readonly #requireActor = (credentialHash: string, now: number): Actor => {
        const stored = this.#storage.readComputer();
        if (stored === undefined) {
            throw new RelayError("not_found");
        }
        if (this.#matchesComputerCredential(stored, credentialHash)) {
            return { kind: "computer" };
        }
        const holder = this.#storage.readDeviceByCredential(credentialHash);
        if (holder === undefined) {
            throw new RelayError("unauthorized");
        }
        if (!holdsAccess(holder, now)) {
            throw new RelayError("access_ended");
        }
        return { kind: "device", deviceId: holder.id, accessExpiresAt: holder.accessExpiresAt };
    };

    readonly createSharingLink = async (
        credential: string,
        request: { readonly term: AccessTerm; readonly replaces?: string | undefined },
    ): Promise<CreateSharingLinkResponse> => {
        const credentialHash = await sha256Hex(credential);
        const ticket = generateSecret("sharingTicket");
        const ticketHash = await sha256Hex(ticket);
        const linkId = generateIdentifier();
        const now = this.#now();
        return this.#transaction(() => {
            const actor = this.#requireActor(credentialHash, now);
            const sharerLimit = actor.kind === "device" ? actor.accessExpiresAt : Number.POSITIVE_INFINITY;
            const termSeconds = this.#termSeconds(request.term);
            const chosen = now + termSeconds * 1000;
            const accessExpiresAt = Math.min(chosen, sharerLimit);
            const expiresAt = Math.min(now + SHARING_LINK_LIFETIME_SECONDS * 1000, sharerLimit);
            const sharedByDeviceId = actor.kind === "device" ? actor.deviceId : null;
            if (request.replaces !== undefined) {
                this.#storage.cancelUnusedLink(request.replaces, sharedByDeviceId, now);
            }
            this.#storage.insertSharingLink({
                id: linkId,
                ticketHash,
                accessTermSeconds: termSeconds,
                accessExpiresAt,
                sharedByDeviceId,
                createdAt: now,
                expiresAt,
            });
            // A sharer who holds the same term ends a moment sooner; only a cut longer than a link's life is news.
            const accessLimitedBySharer = chosen - sharerLimit > SHARING_LINK_LIFETIME_SECONDS * 1000;
            return { ticket, expiresAt, linkId, accessExpiresAt, accessLimitedBySharer };
        });
    };

    readonly joinDevice = async (
        ticket: string,
        details: { readonly label: string | null; readonly location: ClientLocation | null },
    ): Promise<JoinDeviceResponse> => {
        const ticketHash = await sha256Hex(ticket);
        const deviceCredential = generateSecret("deviceCredential");
        const credentialHash = await sha256Hex(deviceCredential);
        const deviceId = generateIdentifier();
        const now = this.#now();
        const accessExpiresAt = this.#transaction(() => {
            const link = this.#storage.redeemSharingLink(ticketHash, now);
            if (link === undefined) {
                throw new RelayError("sharing_link_invalid");
            }
            if (link.sharedByDeviceId !== null) {
                const sharer = this.#storage.readDevice(link.sharedByDeviceId);
                if (sharer === undefined || !holdsAccess(sharer, now)) {
                    throw new RelayError("sharing_link_invalid");
                }
            }
            // Links issued before terms were fixed at sharing time count their term from joining.
            const expiresAt = link.accessExpiresAt ?? now + link.accessTermSeconds * 1000;
            this.#storage.insertDevice({
                id: deviceId,
                credentialHash,
                joinedThroughLinkId: link.id,
                label: details.label,
                joinedCity: details.location?.city ?? null,
                joinedCountry: details.location?.country ?? null,
                addedByDeviceId: link.sharedByDeviceId,
                joinedAt: now,
                accessExpiresAt: expiresAt,
            });
            return expiresAt;
        });
        return { deviceId, deviceCredential, accessExpiresAt };
    };

    readonly listDevices = async (credential: string): Promise<readonly DeviceSummary[]> => {
        const credentialHash = await sha256Hex(credential);
        const now = this.#now();
        return this.#transaction(() => {
            const actor = this.#requireActor(credentialHash, now);
            const active = this.#storage.readActiveDevices(now);
            const labels = new Map(active.map((device) => [device.id, device.label]));
            return active.map(
                (device): DeviceSummary => ({
                    id: device.id,
                    label: device.label,
                    joinedAt: device.joinedAt,
                    accessExpiresAt: device.accessExpiresAt,
                    location:
                        device.joinedCountry === null
                            ? null
                            : { city: device.joinedCity, country: device.joinedCountry },
                    addedBy:
                        device.addedByDeviceId === null
                            ? { kind: "computer" }
                            : {
                                  kind: "device",
                                  label:
                                      labels.get(device.addedByDeviceId) ??
                                      this.#storage.readDevice(device.addedByDeviceId)?.label ??
                                      null,
                              },
                    current: actor.kind === "device" && actor.deviceId === device.id,
                }),
            );
        });
    };

    /** Ends a device's access. Any holder of access may end any device's, including its own. */
    readonly endDevice = async (credential: string, deviceId: string): Promise<void> => {
        const credentialHash = await sha256Hex(credential);
        const now = this.#now();
        this.#transaction(() => {
            this.#requireActor(credentialHash, now);
            if (this.#storage.readDevice(deviceId) === undefined) {
                throw new RelayError("device_not_found");
            }
            this.#storage.endDevice(deviceId, now);
        });
    };

    readonly createConnectionTicket = async (deviceCredential: string): Promise<ConnectionTicketResponse> => {
        const credentialHash = await sha256Hex(deviceCredential);
        const connectionTicket = generateSecret("connectionTicket");
        const ticketHash = await sha256Hex(connectionTicket);
        const now = this.#now();
        const expiresAt = now + CONNECTION_TICKET_LIFETIME_MILLISECONDS;
        this.#transaction(() => {
            const stored = this.#storage.readDeviceByCredential(credentialHash);
            if (stored === undefined) {
                throw new RelayError("unauthorized");
            }
            if (!holdsAccess(stored, now)) {
                throw new RelayError("access_ended");
            }
            this.#storage.deleteExpiredConnectionTickets(now);
            this.#storage.insertConnectionTicket({ ticketHash, deviceId: stored.id, expiresAt });
        });
        return { connectionTicket, expiresAt };
    };

    readonly admitViewer = async (connectionTicket: string): Promise<AdmittedViewer> => {
        const ticketHash = await sha256Hex(connectionTicket);
        const now = this.#now();
        return this.#transaction(() => {
            const ticket = this.#storage.takeConnectionTicket(ticketHash);
            if (ticket === undefined || ticket.expiresAt <= now) {
                throw new RelayError("unauthorized");
            }
            const stored = this.#storage.readDevice(ticket.deviceId);
            if (stored === undefined || !holdsAccess(stored, now)) {
                throw new RelayError("access_ended");
            }
            return { deviceId: stored.id, accessExpiresAt: stored.accessExpiresAt };
        });
    };

    /** Replaces the Computer credential and ends every device, sharing link and connection ticket. */
    readonly revokeAllAccess = async (credential: string, computerCredential: string): Promise<RevocationResponse> => {
        const currentHash = await sha256Hex(credential);
        const credentialHash = await sha256Hex(computerCredential);
        const now = this.#now();
        this.#transaction(() => {
            this.#requireComputerCredential(currentHash);
            this.#storage.replaceComputerCredential(credentialHash, now);
            this.#storage.endAllAccess(now);
        });
        return { computerCredential };
    };
}

function holdsAccess(
    device: { readonly endedAt: number | null; readonly accessExpiresAt: number },
    now: number,
): boolean {
    return device.endedAt === null && device.accessExpiresAt > now;
}
