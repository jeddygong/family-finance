ALTER TABLE `holdings` ADD `default_account_id` text REFERENCES accounts(id);--> statement-breakpoint
-- Only a recorded initial payment identifies a default. Later trades may
-- deliberately use other accounts. No cash movement is added or changed.
UPDATE holdings
SET default_account_id = (
  SELECT e.account_id FROM holding_events AS e
  JOIN accounts AS a ON a.id = e.account_id
  WHERE e.holding_id = holdings.id AND e.type = 'buy_initial' AND e.deleted_at IS NULL
    AND a.family_id = holdings.family_id AND a.owner_user_id = holdings.owner_user_id
    AND a.type IN ('bank', 'cash', 'wallet')
  GROUP BY e.holding_id HAVING COUNT(*) = 1
);--> statement-breakpoint
CREATE INDEX `holdings_default_account_id_idx` ON `holdings` (`default_account_id`);
