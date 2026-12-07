-- Every SAC transfer into the Town Hall, plus whether it came through the front door.
CREATE TABLE IF NOT EXISTS transfers (
  id TEXT PRIMARY KEY,            -- "<tx_hash>:<event index>"
  tx_hash TEXT NOT NULL,
  ledger INTEGER NOT NULL,
  ledger_closed_at TEXT NOT NULL,
  sender TEXT NOT NULL,           -- C… or G… that paid
  politician INTEGER,             -- to_muxed_id, NULL when paid to the plain C address
  amount TEXT NOT NULL,           -- stroops, as text (i128)
  kind TEXT NOT NULL,             -- 'donate' (front door) | 'steps' (direct W payment) | 'plain' (no id)
  cycle INTEGER,                  -- from the donate event; NULL for steps/plain
  ministry INTEGER                -- from the donate event
);
CREATE INDEX IF NOT EXISTS transfers_cycle ON transfers (cycle, politician);
CREATE INDEX IF NOT EXISTS transfers_sender ON transfers (sender, cycle);

-- The Town Hall's own `donate` receipts, keyed by tx so transfers can be classified.
CREATE TABLE IF NOT EXISTS donate_events (
  id TEXT PRIMARY KEY,
  tx_hash TEXT NOT NULL,
  ledger INTEGER NOT NULL,
  cycle INTEGER NOT NULL,
  citizen TEXT NOT NULL,
  politician INTEGER NOT NULL,
  ministry INTEGER NOT NULL,
  amount TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS donate_events_tx ON donate_events (tx_hash);

-- Indexer cursors.
CREATE TABLE IF NOT EXISTS cursors (
  key TEXT PRIMARY KEY,
  ledger INTEGER NOT NULL,
  cursor TEXT
);

-- Closed cycles: one row per (cycle, ministry) with the winner, computed at close.
CREATE TABLE IF NOT EXISTS results (
  cycle INTEGER NOT NULL,
  ministry INTEGER NOT NULL,
  politician INTEGER,             -- NULL when nobody donated in that ministry
  total TEXT NOT NULL,
  closed_at TEXT NOT NULL,
  PRIMARY KEY (cycle, ministry)
);

-- Citizens the town has seen (first stipend), for display names and friend codes later.
CREATE TABLE IF NOT EXISTS citizens (
  wallet TEXT PRIMARY KEY,
  first_seen TEXT NOT NULL,
  last_stipend_cycle INTEGER
);
