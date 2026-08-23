import { Router } from 'express';
import { z } from 'zod';
import path from 'node:path';
import fs from 'node:fs/promises';
import { query } from '../db/index.js';
import { enqueue, claim, release } from '../scraper/queue.js';
import { waitForLogin, signalLoginComplete } from '../scraper/login.js';
import { crawlSite } from '../scraper/crawler.js';

const router = Router();

const PAGES_DIR = process.env.SCRAPER_PAGES_DIR
  ?? path.join(process.cwd(), 'data', 'scraper-pages');

// ponytail: depth default lives here (3) — matches the locked Phase 4
// decision. Per-site override travels in the request body.
const DEFAULT_DEPTH = 3;

const addSchema = z.object({
  sites: z.array(z.object({
    url: z.string().url(),
    hint: z.string().max(512).optional(),
    depth: z.number().int().min(1).max(3).optional(),
  })).min(1).max(200),
});

router.post('/sites', async (req, res) => {
  const input = addSchema.parse(req.body);
  const inserted: { id: string; url: string; status: string; depth: number }[] = [];
  for (const s of input.sites) {
    const r = await query<{ id: string; url: string; status: string; depth: number }>(
      `INSERT INTO scraper_sites (url, hint, depth) VALUES ($1, $2, $3)
       RETURNING id, url, status, depth`,
      [s.url, s.hint ?? null, s.depth ?? DEFAULT_DEPTH]
    );
    inserted.push(r.rows[0]);
    enqueue(r.rows[0].id);
  }
  res.json({ inserted });
});

router.get('/sites', async (_req, res) => {
  const r = await query(
    `SELECT id, url, hint, depth, status, error_message, last_login_at,
            page_count, created_at, updated_at
     FROM scraper_sites ORDER BY created_at DESC`
  );
  res.json(r.rows);
});

router.get('/sites/:id', async (req, res) => {
  const r = await query(
    `SELECT id, url, hint, depth, status, error_message, last_login_at,
            page_count, created_at, updated_at
     FROM scraper_sites WHERE id = $1`,
    [req.params.id]
  );
  if (r.rows.length === 0) return res.status(404).json({ error: 'Site not found' });
  res.json(r.rows[0]);
});

router.post('/sites/:id/login-complete', async (req, res) => {
  const r = await query<{ id: string; status: string }>(
    `UPDATE scraper_sites SET last_login_at = NOW(), updated_at = NOW()
     WHERE id = $1 RETURNING id, status`,
    [req.params.id]
  );
  if (r.rows.length === 0) return res.status(404).json({ error: 'Site not found' });
  signalLoginComplete(req.params.id);
  res.json(r.rows[0]);
});

router.get('/sites/:id/pages', async (req, res) => {
  const r = await query(
    `SELECT id, url, depth, html_path, screenshot_path, title, crawled_at
     FROM scraper_pages WHERE site_id = $1 ORDER BY crawled_at`,
    [req.params.id]
  );
  res.json(r.rows);
});

router.get('/pages/:id/html', async (req, res) => {
  const r = await query<{ html_path: string | null }>(
    `SELECT html_path FROM scraper_pages WHERE id = $1`,
    [req.params.id]
  );
  if (r.rows.length === 0 || !r.rows[0].html_path) return res.status(404).json({ error: 'Not found' });
  res.type('text/html').send(await fs.readFile(path.join(PAGES_DIR, r.rows[0].html_path), 'utf8'));
});

router.get('/pages/:id/screenshot', async (req, res) => {
  const r = await query<{ screenshot_path: string | null }>(
    `SELECT screenshot_path FROM scraper_pages WHERE id = $1`,
    [req.params.id]
  );
  if (r.rows.length === 0 || !r.rows[0].screenshot_path) return res.status(404).json({ error: 'Not found' });
  res.sendFile(path.join(PAGES_DIR, r.rows[0].screenshot_path));
});

router.delete('/sites/:id', async (req, res) => {
  await query(`DELETE FROM scraper_sites WHERE id = $1`, [req.params.id]);
  res.json({ success: true });
});

// Per-site config overrides (currently just depth). Only editable while
// queued — depth doesn't take effect once a crawl has started.
const patchSchema = z.object({
  depth: z.number().int().min(1).max(3).optional(),
}).refine((b) => Object.keys(b).length > 0, { message: 'No fields to update' });

router.patch('/sites/:id', async (req, res) => {
  const input = patchSchema.parse(req.body);
  const sets: string[] = [];
  const vals: unknown[] = [];
  let i = 1;
  if (input.depth !== undefined) { sets.push(`depth = $${i++}`); vals.push(input.depth); }
  sets.push(`updated_at = NOW()`);
  vals.push(req.params.id);
  const r = await query<{ id: string; status: string; depth: number }>(
    `UPDATE scraper_sites SET ${sets.join(', ')}
     WHERE id = $${i} AND status = 'queued'
     RETURNING id, status, depth`,
    vals
  );
  if (r.rows.length === 0) return res.status(409).json({ error: 'Site is not editable in its current state' });
  res.json(r.rows[0]);
});

// Retry a failed site: reset status, drop stale pages + observations,
// re-enqueue. Same URL + hint + depth; user just clicks again.
router.post('/sites/:id/retry', async (req, res) => {
  const r = await query<{ id: string; status: string; depth: number }>(
    `UPDATE scraper_sites
       SET status = 'queued',
           error_message = NULL,
           page_count = 0,
           last_login_at = NULL,
           updated_at = NOW()
     WHERE status IN ('failed', 'crawled')
     RETURNING id, status, depth`,
    [req.params.id]
  );
  if (r.rows.length === 0) return res.status(409).json({ error: 'Site is not in a retryable state' });
  // scraper_pages / identity_observations cascade on site delete — manual
  // clear here so a retry doesn't mix old + new observations.
  await query(`DELETE FROM scraper_pages WHERE site_id = $1`, [req.params.id]);
  enqueue(r.rows[0].id);
  res.json(r.rows[0]);
});

router.get('/sites/:id/observations', async (req, res) => {
  const r = await query(
    `SELECT id, kind, label, target_url, target_name, weight, observed_at
     FROM identity_observations
     WHERE scraper_site_id = $1
     ORDER BY observed_at DESC
     LIMIT 500`,
    [req.params.id]
  );
  res.json(r.rows);
});

// How many sites crawl at once. The persistent Chromium context already
// supports multiple pages, and crawlSite() opens its own — so this costs
// nothing but a number. Decided 2026-08-23: take the parallelism that is
// already free rather than waiting on a backlog threshold to define itself.
// Kept small on purpose: each worker drives a VISIBLE window the user may
// have to log into, and every site is throttled independently anyway.
const SCRAPER_CONCURRENCY = Math.max(
  1,
  Number(process.env.SCRAPER_CONCURRENCY ?? 3) || 3
);

// Worker pool — module-level singleton. Each worker polls the shared
// in-memory queue every 500ms while empty, then runs one site through
// login + crawl + status update. `claim()` is atomic by virtue of the
// single-threaded event loop, so no lock is needed.
void (async function workerPool() {
  // Startup recovery: anything left mid-flight from a previous run gets
  // re-queued. Without this, a server restart with a 'crawling' or
  // 'needs_login' row would deadlock forever.
  await query(
    `UPDATE scraper_sites SET status = 'queued', updated_at = NOW()
     WHERE status IN ('crawling', 'needs_login') RETURNING id`
  ).then((r) => {
    for (const row of r.rows) enqueue(row.id);
  });

  async function worker() {
   while (true) {
    const id = claim();
    if (!id) {
      await new Promise((r) => setTimeout(r, 500));
      continue;
    }
    try {
      const r = await query<{ url: string; depth: number; status: string }>(
        `SELECT url, depth, status FROM scraper_sites WHERE id = $1`,
        [id]
      );
      const row = r.rows[0];
      if (!row || row.status === 'failed') { release(); continue; }

      await query(
        `UPDATE scraper_sites SET status = 'needs_login', updated_at = NOW() WHERE id = $1`,
        [id]
      );
      await waitForLogin(id, row.url);

      await query(
        `UPDATE scraper_sites SET status = 'crawling', updated_at = NOW() WHERE id = $1`,
        [id]
      );
      await crawlSite(id, row.url, row.depth);

      await query(
        `UPDATE scraper_sites SET status = 'crawled', updated_at = NOW() WHERE id = $1`,
        [id]
      );
    } catch (err) {
      console.error(`[scraper] site ${id} failed:`, err);
      await query(
        `UPDATE scraper_sites SET status = 'failed', error_message = $1, updated_at = NOW() WHERE id = $2`,
        [err instanceof Error ? err.message : String(err), id]
      );
    } finally {
      release();
    }
   }
  }

  await Promise.all(
    Array.from({ length: SCRAPER_CONCURRENCY }, () => worker())
  );
})();

export default router;
