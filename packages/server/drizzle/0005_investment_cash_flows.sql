ALTER TABLE `holding_events` ADD `account_id` text REFERENCES accounts(id);--> statement-breakpoint
ALTER TABLE `holding_events` ADD `fee_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `holding_events` ADD `reinvest` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `holding_events_account_id_idx` ON `holding_events` (`account_id`);