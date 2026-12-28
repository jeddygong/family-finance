CREATE TABLE `__new_holding_events` (
	`id` text PRIMARY KEY NOT NULL,
	`holding_id` text NOT NULL,
	`type` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`quantity` text,
	`unit_price` text,
	`occurred_on` text NOT NULL,
	`seq` integer NOT NULL,
	`created_by` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`deleted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`holding_id`) REFERENCES `holdings`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "holding_events_type_check" CHECK("__new_holding_events"."type" in ('buy_initial', 'buy_more', 'redeem_part', 'redeem_all', 'valuation', 'dividend')),
	CONSTRAINT "holding_events_amount_non_negative_check" CHECK("__new_holding_events"."amount_cents" >= 0),
	CONSTRAINT "holding_events_seq_positive_check" CHECK("__new_holding_events"."seq" >= 1),
	CONSTRAINT "holding_events_version_positive_check" CHECK("__new_holding_events"."version" >= 1)
);
--> statement-breakpoint
-- Previous versions only recorded total amounts. Leave the new decimal inputs NULL.
INSERT INTO `__new_holding_events`("id", "holding_id", "type", "amount_cents", "occurred_on", "seq", "created_by", "version", "deleted_at", "created_at", "updated_at")
SELECT "id", "holding_id", "type", "amount_cents", "occurred_on", "seq", "created_by", "version", "deleted_at", "created_at", "updated_at" FROM `holding_events`;--> statement-breakpoint
DROP TABLE `holding_events`;--> statement-breakpoint
ALTER TABLE `__new_holding_events` RENAME TO `holding_events`;--> statement-breakpoint
CREATE INDEX `holding_events_holding_date_seq_idx` ON `holding_events` (`holding_id`,`occurred_on`,`seq`);--> statement-breakpoint
ALTER TABLE `holdings` ADD `symbol` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `holdings` ADD `exchange` text DEFAULT '' NOT NULL;
