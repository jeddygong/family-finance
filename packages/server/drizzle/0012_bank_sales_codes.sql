CREATE TABLE `bank_mappings` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`institution_id` text NOT NULL,
	`sales_code` text NOT NULL,
	`china_wealth_reg_code` text NOT NULL,
	`symbol` text NOT NULL,
	`name` text NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`institution_id`) REFERENCES `institutions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bank_mappings_link_unique` ON `bank_mappings` (`family_id`,`institution_id`,`sales_code`,`china_wealth_reg_code`,`symbol`);--> statement-breakpoint
ALTER TABLE `holdings` ADD `sales_code` text DEFAULT '' NOT NULL;