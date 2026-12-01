-- ── 010_ontology.sql — the BFO/ToK/Wikidata schema ────────────────────────
--
-- Multitudes' graph needs an upper ontology, or it is just a pile of
-- strings. Two are combined here:
--
--   BFO (Basic Formal Ontology) — WHAT kinds of things exist and how they
--     relate. entity → continuant / occurrent → material entity,
--     information content entity, process, role, disposition.
--
--   ToK (Henriques' Tree of Knowledge) — WHERE a thing sits in the
--     progression of complexity: four planes (Matter, Life, Mind, Culture)
--     crossed with three levels of analysis (part, whole, group), plus the
--     joint points where a lower plane's information processing becomes the
--     next plane's.
--
-- Wikidata supplies the concrete classes and properties that make the
-- mapping portable — so the same graph can be exported as triples and
-- federated with everything else.
--
-- Every class and property id below was resolved against the live
-- BFO (OLS4) and Wikidata APIs, not typed from memory.

-- ── The four planes ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tok_planes (
  key         TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  description TEXT NOT NULL,
  bfo_iri     TEXT,          -- the BFO class this plane's inhabitants realise
  wikidata_qid TEXT,
  ordinal     INTEGER NOT NULL DEFAULT 0
);

-- ── The three levels of analysis ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tok_levels (
  key         TEXT PRIMARY KEY,
  label       TEXT NOT NULL,
  description TEXT NOT NULL,
  bfo_iri     TEXT,
  ordinal     INTEGER NOT NULL DEFAULT 0
);

-- ── The 12 cells of the lattice ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tok_cells (
  key           TEXT PRIMARY KEY,
  plane_key     TEXT NOT NULL REFERENCES tok_planes(key),
  level_key     TEXT NOT NULL REFERENCES tok_levels(key),
  label         TEXT NOT NULL,
  description   TEXT NOT NULL,
  bfo_iri       TEXT,
  wikidata_qid  TEXT,
  UNIQUE (plane_key, level_key)
);

-- ── Joint points: where one plane's processing becomes the next ─────────────
-- The life→mind and mind→culture transitions are the interesting ones for a
-- digital footprint: behaviour (mind) becomes symbol (culture) the moment
-- it is externalised into a post, a like, a follow.
CREATE TABLE IF NOT EXISTS tok_joint_points (
  key         TEXT PRIMARY KEY,
  from_plane  TEXT NOT NULL REFERENCES tok_planes(key),
  to_plane    TEXT NOT NULL REFERENCES tok_planes(key),
  label       TEXT NOT NULL,
  description TEXT NOT NULL,
  bfo_iri     TEXT,
  wikidata_qid TEXT
);

-- ── Our domain vocabulary, mapped to BFO + Wikidata + a lattice cell ────────
CREATE TABLE IF NOT EXISTS ontology_terms (
  key             TEXT PRIMARY KEY,
  label           TEXT NOT NULL,
  description     TEXT NOT NULL,
  parent_key      TEXT REFERENCES ontology_terms(key),
  bfo_iri         TEXT,
  wikidata_qid    TEXT,
  wikidata_property TEXT,     -- the property that links a thing to this term
  tok_cell_key    TEXT REFERENCES tok_cells(key),
  notes           TEXT
);

CREATE INDEX IF NOT EXISTS idx_ontology_terms_parent ON ontology_terms(parent_key);
CREATE INDEX IF NOT EXISTS idx_ontology_terms_cell   ON ontology_terms(tok_cell_key);

-- ── Where each source's records sit on the lattice ──────────────────────────
-- identity_sensitive marks sources whose records carry identity information
-- about the person (real names, handles, avatars, locations). Those are the
-- ones a "does this site hold identity info?" survey has to answer, and the
-- ones that must never enter an ontology export without a decision.
CREATE TABLE IF NOT EXISTS source_dimensions (
  source_type         TEXT PRIMARY KEY,
  tok_cell_key        TEXT REFERENCES tok_cells(key),
  ontology_term_key   TEXT REFERENCES ontology_terms(key),
  identity_sensitive  BOOLEAN NOT NULL DEFAULT FALSE,
  notes               TEXT
);

-- ── Entity → ontology term (with evidence) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS entity_terms (
  entity_id       UUID NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  ontology_term_id TEXT NOT NULL REFERENCES ontology_terms(key) ON DELETE CASCADE,
  confidence      REAL NOT NULL DEFAULT 0.5,
  evidence        JSONB DEFAULT '[]',   -- item ids / urls that justified it
  asserted_by     TEXT NOT NULL DEFAULT 'heuristic',  -- heuristic | llm | human
  created_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  PRIMARY KEY (entity_id, ontology_term_id)
);

-- ── Typed relations between entities (the graph's edges) ────────────────────
-- One row per asserted edge. `predicate` is a Wikidata property id
-- (P31, P175, P136, …) so the graph exports as triples without a mapping
-- table. `object_uri` allows an edge to a term we have not ingested.
CREATE TABLE IF NOT EXISTS entity_relations (
  id                BIGSERIAL PRIMARY KEY,
  subject_entity_id UUID NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  predicate         TEXT NOT NULL,
  object_entity_id  UUID REFERENCES entities(id) ON DELETE CASCADE,
  object_term_id    TEXT REFERENCES ontology_terms(key) ON DELETE SET NULL,
  object_uri        TEXT,
  confidence        REAL NOT NULL DEFAULT 0.5,
  evidence          JSONB DEFAULT '[]',
  asserted_by       TEXT NOT NULL DEFAULT 'heuristic',
  created_at        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CHECK (object_entity_id IS NOT NULL OR object_term_id IS NOT NULL OR object_uri IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_entity_relations_subject ON entity_relations(subject_entity_id);
CREATE INDEX IF NOT EXISTS idx_entity_relations_object  ON entity_relations(object_entity_id);
CREATE INDEX IF NOT EXISTS idx_entity_relations_pred    ON entity_relations(predicate);

-- ── The source survey: what each site holds, and whether it holds identity ──
-- Filled by the foreground explorer: open the site, log in, look, record.
CREATE TABLE IF NOT EXISTS source_surveys (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  platform         TEXT NOT NULL,
  url              TEXT NOT NULL,
  title            TEXT,
  identity_info    BOOLEAN,          -- NULL = not yet surveyed
  identity_signals JSONB DEFAULT '[]',
  data_layers      JSONB DEFAULT '[]',  -- what the site actually exposes
  notes            TEXT,
  inspected_at     TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  created_at       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE (platform, url)
);

CREATE INDEX IF NOT EXISTS idx_source_surveys_identity ON source_surveys(identity_info);
