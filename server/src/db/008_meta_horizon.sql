-- ── 008_meta_horizon.sql — Meta Horizon / Accounts Center export ───────────
--
-- Additive and idempotent (migrate.ts re-runs every .sql file on every
-- `npm run db:migrate`).
--
-- 1. Four new source_type values, one per layer of the export. Kept apart
--    rather than folded into one 'meta' source on purpose: a Facebook friend
--    and a Horizon friend who only ever meet in-world are not the same
--    relationship, and merging them destroys the facet signal.
-- 2. meta_identity — the self-profile (display name, username, past
--    usernames, avatar ids). One row per export. NOT an entity: it describes
--    YOU, not an external thing, so it lives beside the facets rather than
--    inside the entity graph.

-- ── source_type ─────────────────────────────────────────────────────────────
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'meta_horizon_friend';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'meta_horizon_avatar';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'meta_horizon_world_saved';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'meta_horizon_world_visited';

-- ── meta_identity ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS meta_identity (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  source         TEXT NOT NULL DEFAULT 'meta_horizon',
  display_name   TEXT,
  username       TEXT,
  past_usernames JSONB DEFAULT '[]',
  avatar_ids     JSONB DEFAULT '[]',
  metadata       JSONB DEFAULT '{}',
  exported_at    TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at     TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE(source)
);

CREATE INDEX IF NOT EXISTS idx_meta_identity_source ON meta_identity(source);

DROP TRIGGER IF EXISTS update_meta_identity_updated_at ON meta_identity;
CREATE TRIGGER update_meta_identity_updated_at
  BEFORE UPDATE ON meta_identity
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();
