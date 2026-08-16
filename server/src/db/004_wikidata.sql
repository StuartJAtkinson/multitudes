-- ── 004_wikidata.sql — entities.wikidata_qid + provenance ─────────────────
--
-- Additive. Three columns on `entities`:
--   1. wikidata_qid      — VARCHAR(16) holding the canonical Wikidata ID
--                          ("Q42"). NULL means we haven't tried yet;
--                          '' (empty) after a failed lookup distinguishes
--                          "not attempted" from "attempted, not found".
--   2. wikidata_props    — JSONB holding the matching signal that produced
--                          the QID: { source: 'bluesky', property: 'P8972',
--                          value: '...' } or { source: 'name',
--                          confidence: 'low' }. Used for audit + replay.
--   3. resolved_at       — TIMESTAMPTZ of the most recent lookup. NULL
--                          until first attempt.
--
-- Why a `resolved_at` column: external-id lookups are rate-limited
-- (Wikidata MWAPI ~50 req/s per IP) and the resolve script is opt-in
-- anyway — but a row with resolved_at in the past should never be
-- re-resolved unless the user asks for a refresh.
--
-- Idempotent — migrate.ts can re-run safely.

ALTER TABLE entities
  ADD COLUMN IF NOT EXISTS wikidata_qid   VARCHAR(16),
  ADD COLUMN IF NOT EXISTS wikidata_props  JSONB,
  ADD COLUMN IF NOT EXISTS resolved_at     TIMESTAMPTZ;

-- Partial index: only entities with a QID. The dedupe signal in the
-- suggest pass does an entities.wikidata_qid = ? lookup on candidate
-- pairs — that should be O(log n) over the set that has one.
CREATE INDEX IF NOT EXISTS idx_entities_wikidata_qid
  ON entities(wikidata_qid)
  WHERE wikidata_qid IS NOT NULL;
