-- Seats know their cycle span, so self-gifts can be excluded in SQL without knowing the week length.
ALTER TABLE seats ADD COLUMN first_cycle INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seats ADD COLUMN last_cycle INTEGER NOT NULL DEFAULT 0;

-- Gifts that count: every donate receipt except a candidate's gift to their own seat during their term.
-- The contract accepts those (it cannot tell); the register declines to count them, like any other uncounted payment.
CREATE VIEW IF NOT EXISTS counted_donations AS
  SELECT d.* FROM donate_events d
  WHERE NOT EXISTS (
    SELECT 1 FROM seats s
    WHERE s.politician = d.politician AND s.wallet = d.citizen AND d.cycle BETWEEN s.first_cycle AND s.last_cycle
  );
