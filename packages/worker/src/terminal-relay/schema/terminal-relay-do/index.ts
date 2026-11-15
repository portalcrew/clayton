import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** The single Computer this Durable Object relays for. Credentials are stored only as SHA-256 digests. */
export const computer = sqliteTable("computer", {
    computerId: text("computer_id").primaryKey(),
    credentialHash: text("credential_hash").notNull(),
    createdAt: integer("created_at").notNull(),
    credentialRotatedAt: integer("credential_rotated_at").notNull(),
    /** The digest the last rotation replaced: presenting that credential again is reuse. Revocation clears it. */
    previousCredentialHash: text("previous_credential_hash"),
    /** When reuse was detected. From then on every access has ended and no Computer credential works. */
    credentialReusedAt: integer("credential_reused_at"),
});

/**
 * A sharing link admits one device, once, before it expires. A link shared by a device stops working when that
 * device's access ends, and never grants access beyond the sharer's own.
 */
export const sharingLink = sqliteTable("sharing_link", {
    id: text("id").primaryKey(),
    ticketHash: text("ticket_hash").notNull().unique(),
    accessTermSeconds: integer("access_term_seconds").notNull(),
    /** When the joining device's access ends; null for links issued before it was fixed at sharing time. */
    accessExpiresAt: integer("access_expires_at"),
    /** The device that shared the link; null when the Computer shared it. */
    sharedByDeviceId: text("shared_by_device_id"),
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
        /** How the browser described itself when it joined. A hint, not an identity. */
        label: text("label"),
        /** Where Cloudflare located the device when it joined. The relay never stores IP addresses. */
        joinedCity: text("joined_city"),
        joinedCountry: text("joined_country"),
        /** The device whose link this device opened; null when the Computer shared the link. */
        addedByDeviceId: text("added_by_device_id"),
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
