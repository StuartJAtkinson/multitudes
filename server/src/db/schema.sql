-- Data Reclaimer Database Schema

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Source type enum (idempotent: see entity_kind below for the DO block)
DO $$ BEGIN
  CREATE TYPE source_type AS ENUM (
    'chrome_bookmark',
    'github_star',
    'bluesky_follow',
    'youtube_subscription',
    'facebook_like',
    'manual'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Categories table
CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL,
  parent_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  path VARCHAR(512) NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE(path)
);

-- Items table
CREATE TABLE IF NOT EXISTS items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title VARCHAR(512) NOT NULL,
  url TEXT NOT NULL,
  source_type source_type NOT NULL,
  source_id VARCHAR(255),
  description TEXT,
  metadata JSONB DEFAULT '{}',
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  UNIQUE(source_type, source_id)
);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_items_source_type ON items(source_type);
CREATE INDEX IF NOT EXISTS idx_items_category_id ON items(category_id);
CREATE INDEX IF NOT EXISTS idx_items_created_at ON items(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_categories_path ON categories(path);

-- Trigger to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ language 'plpgsql';

DROP TRIGGER IF EXISTS update_categories_updated_at ON categories;
CREATE TRIGGER update_categories_updated_at
  BEFORE UPDATE ON categories
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_items_updated_at ON items;
CREATE TRIGGER update_items_updated_at
  BEFORE UPDATE ON items
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- ── Multitudes identity layer ──────────────────────────────────────────────
-- Item (raw, per-platform) → Entity (canonical external node) → Facet (your identity)

-- Entity kind. DO block so re-running schema.sql doesn't error on the type.
DO $$ BEGIN
  CREATE TYPE entity_kind AS ENUM ('person', 'business', 'product', 'media');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Facets: the user's identities. One email each (1:1). channels/apps are
-- per-facet lists kept as JSONB — ponytail: normalize into tables only if we
-- need to query "which facets need instagram" across facets.
--   channels: { "<platform>": "needed" | "unnecessary" }
--   apps:     [ "<app slug>", ... ]
CREATE TABLE IF NOT EXISTS facets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL,
  email VARCHAR(320) UNIQUE,
  channels JSONB DEFAULT '{}',
  apps JSONB DEFAULT '[]',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Entities: canonical external node. The same band/person across all its
-- platform handles is ONE row. "decided = true" marks an anchor used to
-- dedupe/assign new leaves on later clustering iterations. Assigned to at most
-- one facet (entity→facet is 1:1; a facet has many entities).
CREATE TABLE IF NOT EXISTS entities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(512) NOT NULL,
  kind entity_kind NOT NULL DEFAULT 'media',
  facet_id UUID REFERENCES facets(id) ON DELETE SET NULL,
  decided BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Items are the per-platform appearances of an entity (resolution pass 1).
ALTER TABLE items ADD COLUMN IF NOT EXISTS entity_id UUID REFERENCES entities(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_items_entity_id ON items(entity_id);
CREATE INDEX IF NOT EXISTS idx_entities_facet_id ON entities(facet_id);
CREATE INDEX IF NOT EXISTS idx_entities_decided ON entities(decided) WHERE decided;

DROP TRIGGER IF EXISTS update_facets_updated_at ON facets;
CREATE TRIGGER update_facets_updated_at
  BEFORE UPDATE ON facets
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_entities_updated_at ON entities;
CREATE TRIGGER update_entities_updated_at
  BEFORE UPDATE ON entities
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Live snapshot view for the suggest endpoint: every entity not yet bound to
-- a facet, plus a count of items per entity and the most-common URL host.
--
-- This view deliberately does NOT select entities.wikidata_qid: schema.sql
-- runs first, and 004 adds that column afterwards. 006 recreates this view
-- with wikidata_qid included. DROP first because CREATE OR REPLACE VIEW
-- cannot drop a column from an existing view.
DROP VIEW IF EXISTS v_unassigned_entities;
CREATE VIEW v_unassigned_entities AS
SELECT
  e.id,
  e.name,
  e.kind,
  e.decided,
  e.metadata,
  COALESCE(SUM((i.metadata->>'host_count')::int), 0) AS item_count,
  -- Cheap "what domain is this thing on" signal: most-common host across items.
  (
    SELECT host
    FROM (
      SELECT
        -- ponytail: inline urlparse; saves adding a dep just to read host
        split_part(regexp_replace(url, '^https?://(www\.)?', ''), '/', 1) AS host,
        COUNT(*) AS c
      FROM items
      WHERE entity_id = e.id
      GROUP BY host
      ORDER BY c DESC
      LIMIT 1
    ) h
  ) AS primary_host
FROM entities e
LEFT JOIN items i ON i.entity_id = e.id
WHERE e.facet_id IS NULL
GROUP BY e.id, e.name, e.kind, e.decided, e.metadata;
