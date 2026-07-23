-- ── 002_shared_core.sql — adopt the shared core schema in Multitudes ───────
--
-- This migration is intentionally additive. The abstract schema lives in
-- ../../../multitudes-schema.sql; here we wire Multitudes' existing
-- `items`/`facets` tables to the shared concepts without renaming
-- (Multitudes stays on its current names; the shared schema is the abstract
-- version sibling projects adopt or port).
--
-- Adds:
--   1. merge_evidence table + indexes + UNIQUE(kept, absorbed)
--   2. v_dedupe_candidates view (heuristic pre-merge feed)
--   3. v_merge_history view (audit trail)
--   4. idx_entities_one_group partial unique index (entity→facet 1:1 invariant)
--   5. entities_name_trgm GIN index on lower(name) for fuzzy lookup
--
-- Live data preserved: 3,513 items, 3,499 entities, 5 facets (as of 2026-07-04).

-- ── merge_evidence ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS merge_evidence (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  kept_entity_id UUID NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  absorbed_entity_id UUID NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  kind VARCHAR(32) NOT NULL,
  confidence SMALLINT NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  rationale TEXT,
  raw_items JSONB NOT NULL DEFAULT '{}',
  merged_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (kept_entity_id, absorbed_entity_id)
);

CREATE INDEX IF NOT EXISTS idx_merge_evidence_kept     ON merge_evidence(kept_entity_id);
CREATE INDEX IF NOT EXISTS idx_merge_evidence_absorbed ON merge_evidence(absorbed_entity_id);
CREATE INDEX IF NOT EXISTS idx_merge_evidence_kind     ON merge_evidence(kind);

-- ── v_dedupe_candidates ───────────────────────────────────────────────────
-- Heuristic pre-merge feed. Same-name buckets with the "distinct kinds"
-- filter baked in. The dedup endpoint can consume this view directly instead
-- of recomputing pairwise.
CREATE OR REPLACE VIEW v_dedupe_candidates AS
WITH same_name AS (
  SELECT lower(trim(name)) AS n, array_agg(id) AS entity_ids
  FROM entities
  WHERE facet_id IS NULL
  GROUP BY lower(trim(name))
  HAVING COUNT(*) > 1
)
SELECT
  'same_name' AS kind,
  n AS bucket_key,
  entity_ids
FROM same_name
WHERE EXISTS (
  SELECT 1 FROM unnest(entity_ids) AS e1
  CROSS JOIN unnest(entity_ids) AS e2
  WHERE e1 <> e2
    AND (SELECT kind FROM entities WHERE id = e1)
     <> (SELECT kind FROM entities WHERE id = e2)
);

-- ── v_merge_history ───────────────────────────────────────────────────────
CREATE OR REPLACE VIEW v_merge_history AS
SELECT
  me.kept_entity_id,
  ke.name AS kept_name,
  me.absorbed_entity_id,
  ae.name AS absorbed_name,
  me.kind,
  me.confidence,
  me.rationale,
  me.merged_at
FROM merge_evidence me
JOIN entities ke ON ke.id = me.kept_entity_id
JOIN entities ae ON ae.id = me.absorbed_entity_id;

-- ── idx_entities_one_group — 1:1 invariant ────────────────────────────────
-- Partial unique index enforces "one facet per entity" at the DB level.
-- Multitudes' app code already enforces this; this is a belt-and-braces
-- defence and matches the shared schema.
CREATE UNIQUE INDEX IF NOT EXISTS idx_entities_one_group
  ON entities(facet_id) WHERE facet_id IS NOT NULL;

-- ── entities_name_trgm — fuzzy name lookup ────────────────────────────────
-- Speeds "is this repo/entity already known?" lookups (the pre-merge check
-- the dedupe endpoint runs per incoming entity).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_entities_name_trgm
  ON entities USING GIN (lower(name) gin_trgm_ops);