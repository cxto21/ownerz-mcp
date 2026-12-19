-- Fixed token amount payment links (e.g. exactly 6 STRK). Null = USD/credits denominated.
ALTER TABLE payment_links ADD COLUMN amount_atomic TEXT;
