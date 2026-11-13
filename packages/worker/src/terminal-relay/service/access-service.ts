import {
    ACCESS_TERMS,
    type AccessTerm,
    type ConnectionTicketResponse,
    type CreateSharingLinkResponse,
    generateIdentifier,
    generateSecret,
    type JoinDeviceResponse,
    type RevocationResponse,
    SHARING_LINK_LIFETIME_SECONDS,
    sha256Hex,
} from "@clayton/client";
import { RelayError } from "../../contracts/relay-error.ts";
import type { AccessStorage } from "../storage/access-storage.ts";

const CONNECTION_TICKET_LIFETIME_MILLISECONDS = 60_000;

/** A device admitted for one viewer socket. */
export interface AdmittedViewer {
    readonly deviceId: string;
    readonly accessExpiresAt: number;
}

/**
 * Decides who may do what for one Computer. The Computer credential controls sharing and revocation; a sharing link
 * admits one device once; a device credential buys short-lived, single-use connection tickets for viewer sockets.
 */
export class AccessService {
    readonly #storage: AccessStorage;
    readonly #now: () => number;

    constructor(storage: AccessStorage, now: () => number) {
        this.#storage = storage;
        this.#now = now;
    }

    readonly initialize = (computerId: string, credentialHash: string): void => {
        const now = this.#now();
        this.#storage.transaction(() => {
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
        if (credentialHash !== stored.credentialHash) {
            throw new RelayError("unauthorized");
        }
    };

    readonly authenticateComputer = async (credential: string): Promise<void> => {
        this.#requireComputerCredential(await sha256Hex(credential));
    };

    readonly createSharingLink = async (credential: string, term: AccessTerm): Promise<CreateSharingLinkResponse> => {
        const credentialHash = await sha256Hex(credential);
        const ticket = generateSecret("sharingTicket");
        const ticketHash = await sha256Hex(ticket);
        const now = this.#now();
        const expiresAt = now + SHARING_LINK_LIFETIME_SECONDS * 1000;
        this.#storage.transaction(() => {
            this.#requireComputerCredential(credentialHash);
            this.#storage.insertSharingLink({
                id: generateIdentifier(),
                ticketHash,
                accessTermSeconds: ACCESS_TERMS[term],
                createdAt: now,
                expiresAt,
            });
        });
        return { ticket, expiresAt };
    };

    readonly joinDevice = async (ticket: string): Promise<JoinDeviceResponse> => {
        const ticketHash = await sha256Hex(ticket);
        const deviceCredential = generateSecret("deviceCredential");
        const credentialHash = await sha256Hex(deviceCredential);
        const deviceId = generateIdentifier();
        const now = this.#now();
        const accessExpiresAt = this.#storage.transaction(() => {
            const link = this.#storage.redeemSharingLink(ticketHash, now);
            if (link === undefined) {
                throw new RelayError("sharing_link_invalid");
            }
            const expiresAt = now + link.accessTermSeconds * 1000;
            this.#storage.insertDevice({
                id: deviceId,
                credentialHash,
                joinedThroughLinkId: link.id,
                joinedAt: now,
                accessExpiresAt: expiresAt,
            });
            return expiresAt;
        });
        return { deviceId, deviceCredential, accessExpiresAt };
    };

    readonly createConnectionTicket = async (deviceCredential: string): Promise<ConnectionTicketResponse> => {
        const credentialHash = await sha256Hex(deviceCredential);
        const connectionTicket = generateSecret("connectionTicket");
        const ticketHash = await sha256Hex(connectionTicket);
        const now = this.#now();
        const expiresAt = now + CONNECTION_TICKET_LIFETIME_MILLISECONDS;
        this.#storage.transaction(() => {
            const stored = this.#storage.readDeviceByCredential(credentialHash);
            if (stored === undefined) {
                throw new RelayError("unauthorized");
            }
            if (stored.endedAt !== null || stored.accessExpiresAt <= now) {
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
        return this.#storage.transaction(() => {
            const ticket = this.#storage.takeConnectionTicket(ticketHash);
            if (ticket === undefined || ticket.expiresAt <= now) {
                throw new RelayError("unauthorized");
            }
            const stored = this.#storage.readDevice(ticket.deviceId);
            if (stored === undefined || stored.endedAt !== null || stored.accessExpiresAt <= now) {
                throw new RelayError("access_ended");
            }
            return { deviceId: stored.id, accessExpiresAt: stored.accessExpiresAt };
        });
    };

    /** Replaces the Computer credential and ends every device, sharing link and connection ticket. */
    readonly revokeAllAccess = async (credential: string): Promise<RevocationResponse> => {
        const currentHash = await sha256Hex(credential);
        const computerCredential = generateSecret("computerCredential");
        const credentialHash = await sha256Hex(computerCredential);
        const now = this.#now();
        this.#storage.transaction(() => {
            this.#requireComputerCredential(currentHash);
            this.#storage.replaceComputerCredential(credentialHash, now);
            this.#storage.endAllAccess(now);
        });
        return { computerCredential };
    };
}
