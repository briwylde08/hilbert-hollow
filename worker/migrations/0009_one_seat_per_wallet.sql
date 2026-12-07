-- One lectern per citizen per week, enforced by the database: the check in claimSeat reads before it writes, so two
-- claims made at the same moment could both pass it.
CREATE UNIQUE INDEX IF NOT EXISTS seats_one_per_wallet ON seats (week, wallet) WHERE vacated_at IS NULL;
