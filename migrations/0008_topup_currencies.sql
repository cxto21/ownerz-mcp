-- Top-up currencies: USDC (6 decimals) or STRK (18 decimals).
-- amount_micro_usdc keeps the USD reference value (100 credits = 1 USD);
-- amount_atomic is the exact token amount as a decimal string (STRK wei
-- exceeds SQLite integer range in JS, so it is stored as TEXT).
ALTER TABLE payment_intents ADD COLUMN currency TEXT NOT NULL DEFAULT 'USDC';
ALTER TABLE payment_intents ADD COLUMN amount_atomic TEXT;
ALTER TABLE payment_intents ADD COLUMN rate_usd TEXT;
ALTER TABLE payment_intents ADD COLUMN rate_source TEXT;
ALTER TABLE payment_intents ADD COLUMN rate_fetched_at INTEGER;
