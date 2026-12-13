-- Keep each build's tag, even when a new base replaces a cached image.
-- Multiple builds can produce the same Docker image ID.
CREATE TABLE IF NOT EXISTS devcontainer_images (
 tag TEXT PRIMARY KEY,
 cache_key TEXT NOT NULL,
 image_id TEXT NOT NULL,
 base_id TEXT NOT NULL,
 revision TEXT NOT NULL,
 last_used INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS devcontainer_cache_lookup ON devcontainer_images(cache_key, last_used DESC);
