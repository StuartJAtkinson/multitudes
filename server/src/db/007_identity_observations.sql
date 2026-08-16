-- ── 007_identity_observations.sql — scraped behaviour observations ────────
--
-- One row per thing the scraper extracts from a page: a follow, a like, a
-- saved item, a profile-metadata field. Distinct from `entities` (which
-- model *identity anchors* — one person with many platform
-- appearances) and from `items` (which are *known URLs* — bookmarks, stars,
-- subs). Observations are *behaviour*: what the user did on the platform.
--
-- Schema:
--   scraper_page_id  — page the observation was extracted from
--   scraper_site_id  — denormalised for site-level queries without the join
--   kind             — 'follow' | 'saved' | 'like' | 'profile_meta'
--   label            — human-readable description ("Liked Page 'Bandcamp'")
--   target_url       — what they followed/liked/saved (the URL)
--   target_name      — display name of the target
--   weight           — observation strength, default 1.0; reserved for
--                      future confidence / frequency scoring
--   raw              — JSONB fragment of the DOM that produced this row,
--                      for audit + replay when extractors change
--
-- Idempotent — migrate.ts picks it up via the *.sql glob.

CREATE TABLE IF NOT EXISTS identity_observations (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scraper_page_id UUID NOT NULL REFERENCES scraper_pages(id) ON DELETE CASCADE,
  scraper_site_id UUID NOT NULL REFERENCES scraper_sites(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL
                  CHECK (kind IN ('follow','saved','like','profile_meta')),
  label           TEXT NOT NULL,
  target_url      TEXT,
  target_name     TEXT,
  weight          REAL NOT NULL DEFAULT 1.0,
  raw             JSONB,
  observed_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_identity_obs_site  ON identity_observations(scraper_site_id);
CREATE INDEX IF NOT EXISTS idx_identity_obs_page  ON identity_observations(scraper_page_id);
CREATE INDEX IF NOT EXISTS idx_identity_obs_kind  ON identity_observations(kind);
