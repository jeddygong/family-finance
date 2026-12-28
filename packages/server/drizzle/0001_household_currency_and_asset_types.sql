CREATE TABLE `__new_holdings` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`name` text NOT NULL,
	`institution_id` text NOT NULL,
	`type` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`first_bought_on` text NOT NULL,
	`maturity_on` text,
	`note` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`updated_by` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`deleted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`institution_id`) REFERENCES `institutions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "holdings_type_check" CHECK("__new_holdings"."type" in ('demand', 'fixed', 'money_market', 'fund', 'stock', 'etf', 'bond', 'other')),
	CONSTRAINT "holdings_version_positive_check" CHECK("__new_holdings"."version" >= 1)
);
--> statement-breakpoint
INSERT INTO `__new_holdings`("id", "family_id", "name", "institution_id", "type", "owner_user_id", "first_bought_on", "maturity_on", "note", "created_by", "updated_by", "version", "deleted_at", "created_at", "updated_at") SELECT "id", "family_id", "name", "institution_id", "type", "owner_user_id", "first_bought_on", "maturity_on", "note", "created_by", "updated_by", "version", "deleted_at", "created_at", "updated_at" FROM `holdings`;--> statement-breakpoint
-- Drizzle runs this migration in a transaction, where SQLite ignores
-- PRAGMA foreign_keys=OFF. Stage every child row (including deleted events)
-- so dropping the parent cannot cascade through the holding history.
CREATE TEMP TABLE `__saved_holding_events` AS SELECT * FROM `holding_events`;--> statement-breakpoint
DELETE FROM `holding_events`;--> statement-breakpoint
DROP TABLE `holdings`;--> statement-breakpoint
ALTER TABLE `__new_holdings` RENAME TO `holdings`;--> statement-breakpoint
INSERT INTO `holding_events` SELECT * FROM `__saved_holding_events`;--> statement-breakpoint
DROP TABLE `__saved_holding_events`;--> statement-breakpoint
CREATE INDEX `holdings_family_institution_idx` ON `holdings` (`family_id`,`institution_id`);--> statement-breakpoint
ALTER TABLE `families` ADD `currency` text DEFAULT 'CNY' NOT NULL;--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `gain_color` text DEFAULT 'red-up' NOT NULL;
