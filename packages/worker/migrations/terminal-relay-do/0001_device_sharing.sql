ALTER TABLE `device` ADD `label` text;--> statement-breakpoint
ALTER TABLE `device` ADD `joined_city` text;--> statement-breakpoint
ALTER TABLE `device` ADD `joined_country` text;--> statement-breakpoint
ALTER TABLE `device` ADD `added_by_device_id` text;--> statement-breakpoint
ALTER TABLE `sharing_link` ADD `access_expires_at` integer;--> statement-breakpoint
ALTER TABLE `sharing_link` ADD `shared_by_device_id` text;