-- Data Reclaimer Database Schema

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Source type enum
CREATE TYPE source_type AS ENUM (
  'chrome_bookmark',
  'github_star',
  'bluesky_follow',
  'youtube_subscription',
  'facebook_like',
  'manual'
);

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

CREATE TRIGGER update_categories_updated_at
  BEFORE UPDATE ON categories
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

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

CREATE TRIGGER update_facets_updated_at
  BEFORE UPDATE ON facets
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_entities_updated_at
  BEFORE UPDATE ON entities
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();
