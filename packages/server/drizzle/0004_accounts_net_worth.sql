CREATE TABLE `account_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`type` text NOT NULL,
	`from_account_id` text,
	`to_account_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`occurred_on` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "account_movements_kind_check" CHECK(
      ("account_movements"."type" = 'adjustment' and "account_movements"."from_account_id" is null and "account_movements"."amount_cents" != 0) or
      ("account_movements"."type" = 'transfer' and "account_movements"."from_account_id" is not null and
        "account_movements"."from_account_id" != "account_movements"."to_account_id" and "account_movements"."amount_cents" > 0)
    )
);
--> statement-breakpoint
CREATE INDEX `account_movements_family_date_idx` ON `account_movements` (`family_id`,`occurred_on`);--> statement-breakpoint
CREATE INDEX `account_movements_from_idx` ON `account_movements` (`from_account_id`);--> statement-breakpoint
CREATE INDEX `account_movements_to_idx` ON `account_movements` (`to_account_id`);--> statement-breakpoint
CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`family_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`opening_cents` integer NOT NULL,
	`opened_on` text NOT NULL,
	`archived_at` text,
	`version` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "accounts_type_check" CHECK("accounts"."type" in ('bank', 'cash', 'wallet', 'credit', 'asset', 'loan')),
	CONSTRAINT "accounts_opening_check" CHECK("accounts"."opening_cents" >= 0),
	CONSTRAINT "accounts_version_check" CHECK("accounts"."version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_family_owner_name_unique` ON `accounts` (`family_id`,`owner_user_id`,`name`);--> statement-breakpoint
ALTER TABLE `transactions` ADD `account_id` text REFERENCES accounts(id);--> statement-breakpoint
CREATE INDEX `transactions_account_id_idx` ON `transactions` (`account_id`);