import { and, eq, gt, isNull, lte } from "drizzle-orm";
import type { RelayDatabase } from "../infra/database.ts";
import { computer, connectionTicket, device, sharingLink } from "../schema/terminal-relay-do/index.ts";

/** Persistence of the Computer's access records. Domain decisions belong to the access service. */
export interface AccessStorage {
    readonly readComputer: () => typeof computer.$inferSelect | undefined;
    readonly insertComputer: (row: typeof computer.$inferInsert) => void;
    readonly insertSharingLink: (row: typeof sharingLink.$inferInsert) => void;
    /** Marks an open sharing link redeemed and returns it, or returns undefined when no open link matches. */
    readonly redeemSharingLink: (ticketHash: string, now: number) => typeof sharingLink.$inferSelect | undefined;
    readonly insertDevice: (row: typeof device.$inferInsert) => void;
    readonly readDeviceByCredential: (credentialHash: string) => typeof device.$inferSelect | undefined;
    readonly readDevice: (deviceId: string) => typeof device.$inferSelect | undefined;
    readonly insertConnectionTicket: (row: typeof connectionTicket.$inferInsert) => void;
    /** Removes a connection ticket and returns it, so each ticket admits at most one socket. */
    readonly takeConnectionTicket: (ticketHash: string) => typeof connectionTicket.$inferSelect | undefined;
    readonly deleteExpiredConnectionTickets: (now: number) => void;
    readonly replaceComputerCredential: (credentialHash: string, now: number) => void;
    readonly endAllAccess: (now: number) => void;
    readonly transaction: <T>(work: () => T) => T;
}

export function createAccessStorage(db: RelayDatabase, storage: DurableObjectStorage): AccessStorage {
    return {
        readComputer: () => db.select().from(computer).get(),
        insertComputer: (row) => {
            db.insert(computer).values(row).run();
        },
        insertSharingLink: (row) => {
            db.insert(sharingLink).values(row).run();
        },
        redeemSharingLink: (ticketHash, now) =>
            db
                .update(sharingLink)
                .set({ redeemedAt: now })
                .where(
                    and(
                        eq(sharingLink.ticketHash, ticketHash),
                        isNull(sharingLink.redeemedAt),
                        isNull(sharingLink.cancelledAt),
                        gt(sharingLink.expiresAt, now),
                    ),
                )
                .returning()
                .get(),
        insertDevice: (row) => {
            db.insert(device).values(row).run();
        },
        readDeviceByCredential: (credentialHash) =>
            db.select().from(device).where(eq(device.credentialHash, credentialHash)).get(),
        readDevice: (deviceId) => db.select().from(device).where(eq(device.id, deviceId)).get(),
        insertConnectionTicket: (row) => {
            db.insert(connectionTicket).values(row).run();
        },
        takeConnectionTicket: (ticketHash) =>
            db.delete(connectionTicket).where(eq(connectionTicket.ticketHash, ticketHash)).returning().get(),
        deleteExpiredConnectionTickets: (now) => {
            db.delete(connectionTicket).where(lte(connectionTicket.expiresAt, now)).run();
        },
        replaceComputerCredential: (credentialHash, now) => {
            db.update(computer).set({ credentialHash, credentialRotatedAt: now }).run();
        },
        endAllAccess: (now) => {
            db.update(device).set({ endedAt: now }).where(isNull(device.endedAt)).run();
            db.update(sharingLink)
                .set({ cancelledAt: now })
                .where(and(isNull(sharingLink.redeemedAt), isNull(sharingLink.cancelledAt)))
                .run();
            db.delete(connectionTicket).run();
        },
        transaction: (work) => storage.transactionSync(work),
    };
}
