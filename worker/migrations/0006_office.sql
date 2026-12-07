-- Signed writes: one-time nonces and a cache of each wallet's passkey public key (read from the wallet contract).
CREATE TABLE IF NOT EXISTS nonces (
  nonce TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  expires TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS wallet_keys (
  wallet TEXT NOT NULL,
  credential_id TEXT NOT NULL,       -- base64url
  public_key TEXT NOT NULL,          -- base64url, 65-byte uncompressed P-256
  fetched TEXT NOT NULL,
  PRIMARY KEY (wallet, credential_id)
);

-- Players running for office: one seat per ministry per week.
CREATE TABLE IF NOT EXISTS seats (
  week INTEGER NOT NULL,
  ministry INTEGER NOT NULL,
  politician INTEGER NOT NULL,       -- the candidate id in the ministry's range
  wallet TEXT NOT NULL,
  name TEXT NOT NULL,
  platform TEXT NOT NULL,
  claimed_at TEXT NOT NULL,
  vacated_at TEXT,
  landmark BLOB,                     -- 96x96 PNG, generated once from the platform
  landmark_label TEXT,
  landmark_description TEXT,
  landmark_prompt TEXT,
  landmark_object TEXT,              -- PixelLab object id while drawing
  payout_hash TEXT,
  payout_amount TEXT,
  PRIMARY KEY (week, ministry)
);
CREATE INDEX IF NOT EXISTS seats_wallet ON seats (wallet, week);
