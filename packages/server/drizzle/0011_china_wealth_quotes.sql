ALTER TABLE `holdings` ADD `china_wealth_reg_code` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `market_settings` ADD `china_wealth_enabled` integer DEFAULT false NOT NULL;