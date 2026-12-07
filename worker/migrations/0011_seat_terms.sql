-- A candidate's term starts when they claim the seat, not at the start of the week.
--   first_ledger: the last ledger closed before the claim. Only gifts in later ledgers are the candidate's.
--   term_cycle:   the cycle the claim was made in. Day wins before it belong to whoever stood then.
-- first_cycle stays the first cycle of the seat's week: it says which week's number this row is.
ALTER TABLE seats ADD COLUMN first_ledger INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seats ADD COLUMN term_cycle INTEGER;

-- Seats claimed before this column existed: work the ledger out from the transfers the register had seen by then.
UPDATE seats SET first_ledger = COALESCE(
  (SELECT MAX(t.ledger) FROM transfers t
   WHERE CAST(strftime('%s', t.ledger_closed_at) AS INTEGER) <= CAST(strftime('%s', seats.claimed_at) AS INTEGER)),
  0);

-- Gifts that count: every donate receipt, except a candidate's gift to their own seat, and except a gift sent to a
-- seat's number before its holder claimed it. The contract accepts both (it cannot tell); the register declines to
-- count them, like any other uncounted payment.
DROP VIEW IF EXISTS counted_donations;
CREATE VIEW counted_donations AS
  SELECT d.* FROM donate_events d
  WHERE NOT EXISTS (
    SELECT 1 FROM seats s
    WHERE s.politician = d.politician AND d.cycle BETWEEN s.first_cycle AND s.last_cycle
      AND (s.wallet = d.citizen OR d.ledger <= s.first_ledger)
  );
