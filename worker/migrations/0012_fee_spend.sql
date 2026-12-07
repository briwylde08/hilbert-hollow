-- What the town has paid in fees for citizens' own transactions, per day. The sponsor stops for the day when the
-- total reaches the budget (FEE_BUDGET_STROOPS), so one busy or hostile caller cannot spend without limit.
CREATE TABLE IF NOT EXISTS fee_spend (
  cycle INTEGER PRIMARY KEY,
  stroops INTEGER NOT NULL DEFAULT 0,
  sends INTEGER NOT NULL DEFAULT 0
);
