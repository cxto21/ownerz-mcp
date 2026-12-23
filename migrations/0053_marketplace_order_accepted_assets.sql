-- Order snapshot of the listing's accepted assets plus the buyer's
-- chosen asset (currency). Legacy orders backfill to their currency.
ALTER TABLE marketplace_orders ADD COLUMN accepted_assets TEXT;
UPDATE marketplace_orders SET accepted_assets = json_array(currency)
 WHERE accepted_assets IS NULL;
