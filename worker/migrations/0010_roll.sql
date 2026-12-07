-- The town roll: who has checked in, and when each was last in town.
ALTER TABLE citizens ADD COLUMN last_seen TEXT;
UPDATE citizens SET last_seen = COALESCE(plot_updated, look_updated, first_seen);

-- Stars: citizens a wallet has marked on the roll, to keep them at the top. One-way; nobody is told.
CREATE TABLE IF NOT EXISTS stars (
  wallet TEXT NOT NULL,   -- who starred
  starred TEXT NOT NULL,  -- whom
  created TEXT NOT NULL,
  PRIMARY KEY (wallet, starred)
);
