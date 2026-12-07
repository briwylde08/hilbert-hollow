-- The Friday general election: one row per closed week (WEEK_EVERY cycles).
-- finalists, by_chest and by_champions are JSON; the race itself is only ever
-- re-derived from donate_events + results, this row is the record of the reveal.
CREATE TABLE IF NOT EXISTS weeks (
  week INTEGER PRIMARY KEY,
  first_cycle INTEGER NOT NULL,
  last_cycle INTEGER NOT NULL,
  closed_at TEXT NOT NULL,
  finalists TEXT NOT NULL,       -- JSON: [{politician, role: 'champion'|'wildcard', ministry?, wins, chest, champions}]
  winner INTEGER,                -- NULL when nobody donated that week
  by_chest TEXT NOT NULL,        -- JSON: {politician: stroops as string}
  by_champions TEXT NOT NULL     -- JSON: {politician: number of players whose champion they were}
);
