-- The request board in the square: what citizens would like the town to do next, and who has seconded each one.
-- Every request passes the same check as names and platforms before it is written here. `removed_at` takes one
-- down (its author, or the operator) without losing the record.
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wallet TEXT NOT NULL,
  text TEXT NOT NULL,
  cycle INTEGER NOT NULL,
  created TEXT NOT NULL,
  removed_at TEXT
);
CREATE INDEX IF NOT EXISTS requests_by_wallet ON requests (wallet, cycle);
CREATE TABLE IF NOT EXISTS request_seconds (
  request_id INTEGER NOT NULL,
  wallet TEXT NOT NULL,
  created TEXT NOT NULL,
  PRIMARY KEY (request_id, wallet)
);
