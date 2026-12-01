-- ── 009_temporal.sql — the "when" layer + the change log ──────────────────
--
-- Everything so far answers "what did I follow" and "which facet is it in".
-- Nothing answered "when", which is what makes a date-filtered analysis, a
-- daily adjust, and a semantic assistant possible. This migration adds:
--
--   1. Four timestamps on items:
--        published_at — when the THING happened (repo created, video
--                       published, track released, post written)
--        related_at   — when YOU engaged with it (starred, followed,
--                       subscribed, saved). This is the date a facet's
--                       history is told in.
--        first_seen_at — when WE first observed it (our own clock)
--        last_seen_at  — when we last observed it still there. The gap
--                       between two runs is the drift window.
--
--   2. import_runs — one row per import. The spine of the daily adjust:
--      what ran, when, over which sources, and how much moved.
--
--   3. item_events — an append-only change log (added / removed / updated /
--      reappeared). An event log makes a daily re-cluster bounded: only the
--      entities touched by recent events need re-examining, instead of
--      re-clustering the whole corpus and hoping the result is stable.
--
-- Idempotent: migrate.ts re-runs every file.

-- ── items: the four clocks ──────────────────────────────────────────────────
ALTER TABLE items ADD COLUMN IF NOT EXISTS published_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE items ADD COLUMN IF NOT EXISTS related_at   TIMESTAMP WITH TIME ZONE;
ALTER TABLE items ADD COLUMN IF NOT EXISTS first_seen_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW();
ALTER TABLE items ADD COLUMN IF NOT EXISTS last_seen_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_items_published_at ON items(published_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_items_related_at   ON items(related_at   DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_items_last_seen    ON items(last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_items_source_seen  ON items(source_type, last_seen_at DESC);

-- ── import_runs ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS import_runs (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  source       TEXT NOT NULL,
  source_types TEXT[] NOT NULL DEFAULT '{}',
  started_at   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  finished_at  TIMESTAMP WITH TIME ZONE,
  status       TEXT NOT NULL DEFAULT 'running',   -- running | ok | error
  added        INTEGER NOT NULL DEFAULT 0,
  removed      INTEGER NOT NULL DEFAULT 0,
  unchanged    INTEGER NOT NULL DEFAULT 0,
  error        TEXT,
  note         TEXT
);

CREATE INDEX IF NOT EXISTS idx_import_runs_started ON import_runs(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_import_runs_source  ON import_runs(source, started_at DESC);

-- ── item_events ─────────────────────────────────────────────────────────────
-- Append-only. item_id is a soft reference (no FK): an item can be deleted
-- by a later import, and the event that said it disappeared must survive.
CREATE TABLE IF NOT EXISTS item_events (
  id          BIGSERIAL PRIMARY KEY,
  run_id      UUID REFERENCES import_runs(id) ON DELETE SET NULL,
  source_type TEXT NOT NULL,
  source_id   TEXT NOT NULL,
  item_id     UUID,
  title       TEXT,
  event       TEXT NOT NULL,   -- added | removed | updated | reappeared
  occurred_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  detail      JSONB DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_item_events_occurred ON item_events(occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_item_events_source   ON item_events(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_item_events_run      ON item_events(run_id);
CREATE INDEX IF NOT EXISTS idx_item_events_event    ON item_events(event, occurred_at DESC);
