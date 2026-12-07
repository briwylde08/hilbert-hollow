-- A citizen's chosen name and look (base figure + colours), set at the registrar.
ALTER TABLE citizens ADD COLUMN name TEXT;
ALTER TABLE citizens ADD COLUMN look TEXT;      -- JSON: { base, skin, hair, top, bottom }
ALTER TABLE citizens ADD COLUMN look_updated TEXT;
