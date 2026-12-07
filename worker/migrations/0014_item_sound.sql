-- The noise a daily item makes when tried, one of shared/sounds.ts, or NULL for a silent item (most of them).
ALTER TABLE policies ADD COLUMN sound TEXT;
