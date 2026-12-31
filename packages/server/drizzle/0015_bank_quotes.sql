ALTER TABLE `holdings` ADD `bank_provider` text;--> statement-breakpoint
ALTER TABLE `market_settings` ADD `bank_enabled` integer DEFAULT false NOT NULL;