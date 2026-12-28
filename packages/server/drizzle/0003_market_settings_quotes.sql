CREATE TABLE `market_cache` (
	`instrument` text PRIMARY KEY NOT NULL,
	`fetched_at` integer NOT NULL,
	`quotes` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `market_requests` (
	`id` integer PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`requested_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `market_requests_time_idx` ON `market_requests` (`requested_at`);--> statement-breakpoint
CREATE TABLE `market_settings` (
	`family_id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`china_enabled` integer NOT NULL,
	`global_provider` text NOT NULL,
	`auto_sync` integer NOT NULL,
	`credentials` text NOT NULL,
	`last_sync_at` text,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `market_status` (
	`holding_id` text PRIMARY KEY NOT NULL,
	`instrument` text NOT NULL,
	`last_attempt_at` text NOT NULL,
	`last_success_at` text,
	`quote_date` text,
	`error` text,
	FOREIGN KEY (`holding_id`) REFERENCES `holdings`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `holding_events` ADD `provider` text;