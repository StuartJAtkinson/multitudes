-- ── 005_scraper.sql — Playwright-driven rich-identity scraper ─────────────
--
-- Two tables. The scraper queues URLs the user logs into, then crawls each
-- at 3s/command depth-N, saving raw HTML + screenshot per page.
--
-- scraper_sites — one row per URL the user added. Status transitions:
--   queued        waiting in queue
--   needs_login   browser opened, page shows login form → wait for user
--   crawling      user clicked "ready", crawl in progress
--   crawled       finished without error
--   failed        crawler errored, see error_message
--
-- scraper_pages — one row per page crawled under a site. html_path and
-- screenshot_path are relative to data/scraper-pages/ on disk; the server
-- resolves to absolute when serving.
--
-- Idempotent — migrate.ts can re-run safely.

CREATE TABLE IF NOT EXISTS scraper_sites (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  url             TEXT NOT NULL,
  hint            TEXT,                 -- user-supplied category/notes
  depth           INT  NOT NULL DEFAULT 1 CHECK (depth BETWEEN 1 AND 3),
  status          TEXT NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued','needs_login','crawling','crawled','failed')),
  error_message   TEXT,
  last_login_at   TIMESTAMPTZ,
  page_count      INT  NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scraper_sites_status ON scraper_sites(status);

CREATE TABLE IF NOT EXISTS scraper_pages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id         UUID NOT NULL REFERENCES scraper_sites(id) ON DELETE CASCADE,
  url             TEXT NOT NULL,
  depth           INT  NOT NULL,
  html_path       TEXT,                 -- relative path under data/scraper-pages
  screenshot_path TEXT,
  title           TEXT,
  crawled_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scraper_pages_site ON scraper_pages(site_id);
