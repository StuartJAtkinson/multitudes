-- ── 003_oauth_and_kind.sql — items.kind taxonomy + oauth_tokens store ─────
--
-- Additive. Two changes:
--   1. items.kind: per-record taxonomy (the "following vs consumable" split).
--   2. oauth_tokens: encrypted credential blob per source (AES-256-GCM via
--      node:crypto; key in $SETUP_ENCRYPTION_KEY). Stores whatever the
--      connector needs — PAT, app password, OAuth access/refresh pair, etc.
--
-- All DDL is idempotent so migrate.ts can re-run safely. See schema.sql for
-- the canonical `update_updated_at_column()` function definition and the
-- `zzz`-anchored lex sort that puts 003 before schema.sql.

-- ── items.kind ────────────────────────────────────────────────────────────
-- Default 'consumable' so legacy rows stay correct without forcing a value;
-- the UPDATE below flips the 3 source_types that genuinely are subscriptions.
ALTER TABLE items
  ADD COLUMN IF NOT EXISTS kind VARCHAR(16) NOT NULL DEFAULT 'consumable';

-- CONSTRAINT can't be added IF NOT EXISTS in older Postgres; idempotent via DO block.
DO $$ BEGIN
  ALTER TABLE items
    ADD CONSTRAINT items_kind_check CHECK (kind IN ('following', 'consumable'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Backfill: only flips rows still on the default. The WHERE guard means a
-- re-run is a no-op once the migration has already executed.
UPDATE items
SET kind = 'following'
WHERE source_type IN ('github_star', 'youtube_subscription', 'bluesky_follow')
  AND kind = 'consumable';

CREATE INDEX IF NOT EXISTS idx_items_kind ON items(kind);

-- Extend source_type enum with the 9 values the new connectors write. IF NOT
-- EXISTS on each keeps the migration idempotent on re-run.
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'mastodon_favourite';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'mastodon_follow';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'reddit_subreddit';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'reddit_save';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'x_bookmark';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'x_like';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'x_follow';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'spotify_artist';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'spotify_save';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'youtube_watchlater';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'facebook_page';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'facebook_group';

-- ── oauth_tokens ──────────────────────────────────────────────────────────
-- One row per configured source. The blob is the JSON-serialised credential
-- payload (e.g. {token: "..."} for PAT sources, {accessToken, refreshToken,
-- expiresAt} for OAuth). The IV + authTag are AES-GCM's per-message values.
-- Schema doesn't know or care what's inside the blob.
CREATE TABLE IF NOT EXISTS oauth_tokens (
  source         TEXT PRIMARY KEY,
  encrypted_blob BYTEA NOT NULL,
  iv             BYTEA NOT NULL,
  auth_tag       BYTEA NOT NULL,
  updated_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Same trigger pattern as categories / entities / facets / items — see
-- schema.sql:52-70. Re-runnable.
DROP TRIGGER IF EXISTS update_oauth_tokens_updated_at ON oauth_tokens;
CREATE TRIGGER update_oauth_tokens_updated_at
  BEFORE UPDATE ON oauth_tokens
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
