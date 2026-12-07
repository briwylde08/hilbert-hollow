-- An item's own sound, made once from the writer's description of the noise (worker/src/sounds.ts).
-- sound_prompt: the noise in plain words, or NULL for a silent item. sound_clip: the MP3 once it is made.
-- sound_tries counts attempts, so a prompt the generator keeps refusing is given up on; sound_made is when a clip was stored.
ALTER TABLE policies ADD COLUMN sound_prompt TEXT;
ALTER TABLE policies ADD COLUMN sound_clip BLOB;
ALTER TABLE policies ADD COLUMN sound_tries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE policies ADD COLUMN sound_made TEXT;
