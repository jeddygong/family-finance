CREATE TABLE `__new_holdings` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`name` text NOT NULL,
	`institution_id` text NOT NULL,
	`type` text NOT NULL,
	`symbol` text DEFAULT '' NOT NULL,
	`exchange` text DEFAULT '' NOT NULL,
	`owner_user_id` text NOT NULL,
	`default_account_id` text,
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
	FOREIGN KEY (`default_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "holdings_type_check" CHECK("__new_holdings"."type" in ('demand', 'fixed', 'bank_wealth', 'usd_wealth', 'money_market', 'fund', 'stock', 'etf', 'gold', 'bond', 'other')),
	CONSTRAINT "holdings_version_positive_check" CHECK("__new_holdings"."version" >= 1)
);
--> statement-breakpoint
INSERT INTO `__new_holdings`("id", "family_id", "name", "institution_id", "type", "symbol", "exchange", "owner_user_id", "default_account_id", "first_bought_on", "maturity_on", "note", "created_by", "updated_by", "version", "deleted_at", "created_at", "updated_at") SELECT "id", "family_id", "name", "institution_id", "type", "symbol", "exchange", "owner_user_id", "default_account_id", "first_bought_on", "maturity_on", "note", "created_by", "updated_by", "version", "deleted_at", "created_at", "updated_at" FROM `holdings`;--> statement-breakpoint
-- Foreign keys remain enabled inside Drizzle's migration transaction. Save both
-- cascading child tables before rebuilding holdings, including deleted history.
CREATE TEMP TABLE `__saved_holding_events` AS SELECT * FROM `holding_events`;--> statement-breakpoint
CREATE TEMP TABLE `__saved_market_status` AS SELECT * FROM `market_status`;--> statement-breakpoint
DELETE FROM `holding_events`;--> statement-breakpoint
DELETE FROM `market_status`;--> statement-breakpoint
DROP TABLE `holdings`;--> statement-breakpoint
ALTER TABLE `__new_holdings` RENAME TO `holdings`;--> statement-breakpoint
INSERT INTO `holding_events` SELECT * FROM `__saved_holding_events`;--> statement-breakpoint
INSERT INTO `market_status` SELECT * FROM `__saved_market_status`;--> statement-breakpoint
DROP TABLE `__saved_holding_events`;--> statement-breakpoint
DROP TABLE `__saved_market_status`;--> statement-breakpoint
CREATE INDEX `holdings_family_institution_idx` ON `holdings` (`family_id`,`institution_id`);--> statement-breakpoint
CREATE INDEX `holdings_default_account_id_idx` ON `holdings` (`default_account_id`);--> statement-breakpoint
ALTER TABLE `holding_events` ADD `usd_amount_cents` integer;--> statement-breakpoint
ALTER TABLE `holding_events` ADD `usd_fee_cents` integer;--> statement-breakpoint
ALTER TABLE `holding_events` ADD `usd_cny_rate` text;
