import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** The single Computer this Durable Object relays for. Credentials are stored only as SHA-256 digests. */
export const computer = sqliteTable("computer", {
    computerId: text("computer_id").primaryKey(),
    credentialHash: text("credential_hash").notNull(),
    createdAt: integer("created_at").notNull(),
    credentialRotatedAt: integer("credential_rotated_at").notNull(),
});

/** A sharing link admits one device, once, before it expires. */
export const sharingLink = sqliteTable("sharing_link", {
    id: text("id").primaryKey(),
    ticketHash: text("ticket_hash").notNull().unique(),
    accessTermSeconds: integer("access_term_seconds").notNull(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    redeemedAt: integer("redeemed_at"),
    cancelledAt: integer("cancelled_at"),
});

/** A browser device that joined through a sharing link. */
export const device = sqliteTable(
    "device",
    {
        id: text("id").primaryKey(),
        credentialHash: text("credential_hash").notNull().unique(),
        joinedThroughLinkId: text("joined_through_link_id").notNull(),
        joinedAt: integer("joined_at").notNull(),
        accessExpiresAt: integer("access_expires_at").notNull(),
        endedAt: integer("ended_at"),
    },
    (table) => [index("device_access_expires_at").on(table.accessExpiresAt)],
);

/** A single-use, short-lived ticket that admits one viewer WebSocket for a device. */
export const connectionTicket = sqliteTable("connection_ticket", {
    ticketHash: text("ticket_hash").primaryKey(),
    deviceId: text("device_id").notNull(),
    expiresAt: integer("expires_at").notNull(),
});
