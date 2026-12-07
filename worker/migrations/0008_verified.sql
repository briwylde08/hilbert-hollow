-- When a wallet first proved itself with its passkey (a successful sign-in). The stipend desk only serves wallets
-- that have, so one caller cannot collect it for hundreds of addresses it merely names.
ALTER TABLE citizens ADD COLUMN verified_at TEXT;
-- Wallets that have saved a look or a plot already signed in to do so.
UPDATE citizens SET verified_at = first_seen WHERE look IS NOT NULL OR plot IS NOT NULL;
