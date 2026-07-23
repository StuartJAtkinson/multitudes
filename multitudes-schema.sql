-- ── Shared core schema for the multitudes / homelab-designer / git-suite family ──
--
-- Three projects, same skeleton: raw → dedupe/clean → group → analyse → action.
-- Each project owns its own raw table + group table; this file owns the middle:
--
--     raw_items (per-project: chrome bookmarks, scraped projects, scanned repos)
--         │
--         ▼  resolution pass 1 (per-source heuristic)
--     entities  (canonical external node, deduped across sources)
--         │
--         ▼  resolution pass 2 (heuristic + LLM, /merge endpoint)
--     groups    (per-project: facets, nodes, hubs)
--
-- This file is schema-only, no project-specific data. Each project:
--   1. Renames `raw_items`/`source_type` enum values to fit its sources.
--   2. Renames `groups`/`group_kind` to fit its grouping concept.
--   3. Adds typed child tables (per-channel, per-feature, per-node) as needed —
--      do NOT stash typed fields in metadata JSONB.
--
-- Conventions:
--   - UUIDs as primary keys
--   - `decided = true` marks anchor rows used to drive later clustering iterations
--   - Live snapshot views (v_unassigned_*) drive every suggest call — no
--     persisted "alignment state" to drift
--   - `merge_evidence` keeps the trail of every dedupe decision so audits work
--     months later (Multitudes' own gap; the others don't inherit it)

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ── Raw items ──────────────────────────────────────────────────────────────
-- One row per external appearance. (source_type, source_id) is the natural key
-- so re-running an import is a no-op.
CREATE TABLE IF NOT EXISTS raw_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title VARCHAR(512) NOT NULL,
  url TEXT NOT NULL,
  source_type VARCHAR(64) NOT NULL,
  source_id VARCHAR(255),
  description TEXT,
  metadata JSONB NOT NULL DEFAULT '{}',
  entity_id UUID,  -- FK added after entities table; see ALTER TABLE below
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE(source_type, source_id)
);

CREATE INDEX IF NOT EXISTS idx_raw_items_source_type ON raw_items(source_type);
CREATE INDEX IF NOT EXISTS idx_raw_items_entity_id   ON raw_items(entity_id);
CREATE INDEX IF NOT EXISTS idx_raw_items_created_at  ON raw_items(created_at DESC);

-- ── Entities ───────────────────────────────────────────────────────────────
-- Canonical external node. The same project on Awesome-Selfhosted + GitHub +
-- Docker Hub is ONE row. (The same band on GitHub + YouTube + Bluesky is one
-- row.) `decided = true` marks anchors; `group_id` is 1:1 (a group has many
-- entities), enforced via the partial unique index below.
--
-- `kind` is project-specific; pick one of:
--   - Multitudes:      'person' | 'business' | 'product' | 'media'
--   - homelab-designer:'service' | 'stack' | 'utility'
--   - git-suite:       'owned_repo' | 'fork' | 'starred'
CREATE TABLE IF NOT EXISTS entities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(512) NOT NULL,
  kind VARCHAR(64) NOT NULL,
  group_id UUID,  -- FK added after groups table
  decided BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_entities_group_id  ON entities(group_id);
CREATE INDEX IF NOT EXISTS idx_entities_decided   ON entities(decided) WHERE decided;
CREATE INDEX IF NOT EXISTS idx_entities_kind      ON entities(kind);
CREATE INDEX IF NOT EXISTS idx_entities_name_trgm ON entities USING GIN (lower(name) gin_trgm_ops);

-- ── Groups ─────────────────────────────────────────────────────────────────
-- The user's organising unit. One row per:
--   - Multitudes facet:      'academic' | 'business' | 'personal' | …
--   - homelab-designer node: 'always-on' | 'processing' | 'gpu' | …
--   - git-suite hub:         'media-stack' | 'auth-stack' | …
--
-- `slots` is per-group typed child data (channels/apps/workload profile) kept
-- as JSONB on the group row when query pattern is per-group. Normalise into a
-- child table only when a cross-group query appears.
CREATE TABLE IF NOT EXISTS groups (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL,
  kind VARCHAR(64) NOT NULL,
  slots JSONB NOT NULL DEFAULT '{}',
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (kind, name)
);

CREATE INDEX IF NOT EXISTS idx_groups_kind ON groups(kind);

-- ── FK wiring + the "entity→group is 1:1" invariant ────────────────────────
ALTER TABLE raw_items
  ADD CONSTRAINT fk_raw_items_entity
  FOREIGN KEY (entity_id) REFERENCES entities(id) ON DELETE SET NULL;

ALTER TABLE entities
  ADD CONSTRAINT fk_entities_group
  FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE SET NULL;

-- Partial unique index: enforces "one group per entity" without restricting
-- ungrouped entities. NULLS DISTINCT is the SQL standard way to say "many NULLs".
CREATE UNIQUE INDEX IF NOT EXISTS idx_entities_one_group
  ON entities(group_id) WHERE group_id IS NOT NULL;

-- ── Merge evidence ─────────────────────────────────────────────────────────
-- Records WHY a merge happened so audits work later. Written transactionally
-- alongside the items UPDATE + absorbed DELETE in the merge endpoint.
--
-- `kind` describes the evidence type:
--   'same_name'         — exact lower(name) match across distinct sources
--   'token_overlap'     — name token set intersection >= threshold
--   'host_overlap'      — shared primary host + name overlap
--   'structured_source' — verified against an upstream registry/API
--   'llm'               — confirmed by the LLM refine pass
--   'user'              — manual merge via UI
CREATE TABLE IF NOT EXISTS merge_evidence (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  kept_entity_id UUID NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  absorbed_entity_id UUID NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  kind VARCHAR(32) NOT NULL,
  confidence SMALLINT NOT NULL CHECK (confidence BETWEEN 0 AND 100),
  rationale TEXT,
  raw_items JSONB NOT NULL DEFAULT '{}',  -- the items snapshots at merge time
  merged_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (kept_entity_id, absorbed_entity_id)
);

CREATE INDEX IF NOT EXISTS idx_merge_evidence_kept     ON merge_evidence(kept_entity_id);
CREATE INDEX IF NOT EXISTS idx_merge_evidence_absorbed ON merge_evidence(absorbed_entity_id);
CREATE INDEX IF NOT EXISTS idx_merge_evidence_kind     ON merge_evidence(kind);

-- ── updated_at maintenance ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE 'plpgsql';

DO $$
DECLARE t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY['raw_items', 'entities', 'groups']) LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON %I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
  END LOOP;
END $$;

-- ── View: live snapshot of un-grouped entities ─────────────────────────────
-- Re-derived on every suggest call. Replaces Multitudes' v_unassigned_entities.
-- item_count and primary_host come from the entity's raw_items.
CREATE OR REPLACE VIEW v_unassigned_entities AS
SELECT
  e.id,
  e.name,
  e.kind,
  e.decided,
  e.metadata,
  COUNT(i.id)::int AS item_count,
  (
    SELECT host
    FROM (
      SELECT
        split_part(regexp_replace(i2.url, '^https?://(www\.)?', ''), '/', 1) AS host,
        COUNT(*) AS c
      FROM raw_items i2
      WHERE i2.entity_id = e.id
      GROUP BY host
      ORDER BY c DESC
      LIMIT 1
    ) h
  ) AS primary_host
FROM entities e
LEFT JOIN raw_items i ON i.entity_id = e.id
WHERE e.group_id IS NULL
GROUP BY e.id;

-- ── View: dedupe candidate groups (heuristic pre-merge feed) ───────────────
-- Heuristic-only: same-name buckets + token overlap. The LLM refine pass
-- consumes this and emits ProposedMerge[].
CREATE OR REPLACE VIEW v_dedupe_candidates AS
WITH same_name AS (
  SELECT lower(trim(name)) AS n, array_agg(id) AS entity_ids
  FROM entities
  WHERE group_id IS NULL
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

-- ── View: merge history per entity ────────────────────────────────────────
-- Quick "where did this dedup come from?" lookup. Powers the audit trail.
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

-- ── Project-specific overlays ─────────────────────────────────────────────
-- Per-project SQL files add:
--   1. CREATE TYPE for the project's source_type enum (or use VARCHAR + CHECK)
--   2. CREATE TYPE for the project's entity kind enum
--   3. Typed child tables — e.g.:
--        - Multitudes:      facet_channels(facet_id, channel, status)
--        - homelab-designer:node_resources(node_id, cpu_cores, ram_mb, disk_gb)
--        - git-suite:       repo_clusters(hub_id, repo_id, role)
--   4. The project's own views for its "action" surface:
--        - Multitudes:      v_facet_account_needs
--        - homelab-designer:v_node_capacity_plan
--        - git-suite:       v_hub_composition
--
-- Do NOT add typed fields to the `metadata` JSONB once the schema stabilises —
-- promote them to a typed child table instead.

-- ── Bootstrap data ────────────────────────────────────────────────────────
-- Intentionally none. The plan is empty by default in every project.

-- ── Required Postgres extensions ──────────────────────────────────────────
-- pg_trgm speeds the GIN index on lower(name). Add to your migrations:
--   CREATE EXTENSION IF NOT EXISTS pg_trgm;