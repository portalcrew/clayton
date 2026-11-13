CREATE TABLE `computer` (
	`computer_id` text PRIMARY KEY NOT NULL,
	`credential_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`credential_rotated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `connection_ticket` (
	`ticket_hash` text PRIMARY KEY NOT NULL,
	`device_id` text NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `device` (
	`id` text PRIMARY KEY NOT NULL,
	`credential_hash` text NOT NULL,
	`joined_through_link_id` text NOT NULL,
	`joined_at` integer NOT NULL,
	`access_expires_at` integer NOT NULL,
	`ended_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `device_credential_hash_unique` ON `device` (`credential_hash`);--> statement-breakpoint
CREATE INDEX `device_access_expires_at` ON `device` (`access_expires_at`);--> statement-breakpoint
CREATE TABLE `sharing_link` (
	`id` text PRIMARY KEY NOT NULL,
	`ticket_hash` text NOT NULL,
	`access_term_seconds` integer NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`redeemed_at` integer,
	`cancelled_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sharing_link_ticket_hash_unique` ON `sharing_link` (`ticket_hash`);