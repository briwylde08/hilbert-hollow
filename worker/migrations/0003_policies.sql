-- What each politician promises in a policy epoch, written by the model and
-- drawn by PixelLab, with its provenance. One row per (epoch, politician).
CREATE TABLE IF NOT EXISTS policies (
  epoch INTEGER NOT NULL,          -- cycle / POLICY_EVERY
  politician INTEGER NOT NULL,
  status TEXT NOT NULL,            -- 'writing' | 'drawing' | 'ready' | 'failed'
  item_key TEXT,
  item_label TEXT,
  description TEXT,
  pitch TEXT,
  sprite_prompt TEXT,              -- as sent to PixelLab (provenance)
  model TEXT,                      -- model id that wrote the policy (provenance)
  pixellab_object TEXT,            -- PixelLab map object id (provenance)
  sprite BLOB,                     -- the 32x32 PNG, NULL until drawn or if drawing failed
  error TEXT,
  created TEXT NOT NULL,
  updated TEXT NOT NULL,
  PRIMARY KEY (epoch, politician)
);
