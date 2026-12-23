-- Multi-asset marketplace: seller selects accepted assets (USDC/STRK)
-- for a USD-priced listing; buyer chooses one at order/intent time.
-- Legacy rows backfill to their single legacy currency, never wider.
ALTER TABLE payment_links ADD COLUMN accepted_assets TEXT;
UPDATE payment_links SET accepted_assets = json_array(currency)
 WHERE accepted_assets IS NULL;
