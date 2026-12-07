-- A citizen's plot: house and yard style, where each earned drop sits, and which are put away (JSON, see shared/plot.ts).
ALTER TABLE citizens ADD COLUMN plot TEXT;
ALTER TABLE citizens ADD COLUMN plot_updated TEXT;
