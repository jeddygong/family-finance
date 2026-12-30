ALTER TABLE `holdings` ADD `currency` text DEFAULT 'CNY' NOT NULL;--> statement-breakpoint
UPDATE holdings
SET currency = CASE
  WHEN type = 'usd_wealth' THEN 'USD'
  ELSE COALESCE((SELECT currency FROM families WHERE families.id = holdings.family_id), 'CNY')
END;
