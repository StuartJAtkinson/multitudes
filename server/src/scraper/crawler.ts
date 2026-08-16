// Depth-N crawl at 3s throttle between actions. Saves raw HTML + screenshot
// per page under data/scraper-pages/, then runs domain-specific extractors
// to populate identity_observations.
//
// ponytail: throttle is per navigation, not per micro-interaction. Realistic
// per-page budget at depth 3 with 3s/cmd is 15-30min/site. Add a per-page
// timeout / retry budget when this proves out.
import path from 'node:path';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { getBrowser, type Page } from './browser.js';
import { query } from '../db/index.js';
import { genericListWalker, persistObservations } from './extract.js';
import { isFacebook, facebookSubpages, extractFacebook } from './extractors/facebook.js';

const PAGES_DIR = process.env.SCRAPER_PAGES_DIR
  ?? path.join(process.cwd(), 'data', 'scraper-pages');
const THROTTLE_MS = 3000;
const MAX_PAGES_PER_SITE = (depth: number) => Math.max(2, depth * 4);

export async function crawlSite(siteId: string, url: string, depth: number): Promise<number> {
  await fs.mkdir(PAGES_DIR, { recursive: true });
  const ctx = await getBrowser();
  const page = await ctx.newPage();
  let saved = 0;
  try {
    const initialPageId = await navigateAndSave(page, siteId, url, 0);
    await runExtractor(page, siteId, initialPageId, url);
    saved++;

    // Facebook-specific URL expansion: skip the news feed, target the
    // profile sub-pages where account activity is structured.
    const subpages = isFacebook(url)
      ? facebookSubpages(url).slice(0, MAX_PAGES_PER_SITE(depth) - 1)
      : (depth >= 2
          ? (await collectSameOriginLinks(page, url)).slice(0, MAX_PAGES_PER_SITE(depth) - 1)
          : []);

    for (const link of subpages) {
      try {
        const pid = await navigateAndSave(page, siteId, link, 1);
        await runExtractor(page, siteId, pid, link);
        saved++;
      } catch (err) {
        console.error(`[scraper] follow-link failed ${link}:`, err);
      }
    }
  } finally {
    await page.close();
  }
  return saved;
}

async function navigateAndSave(page: Page, siteId: string, url: string, depth: number): Promise<string> {
  await sleep(THROTTLE_MS);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await sleep(THROTTLE_MS);
  const title = await page.title();
  const html = await page.content();
  const screenshot = await page.screenshot({ type: 'png' });
  const id = randomUUID();
  const htmlName = `${id}.html`;
  const pngName = `${id}.png`;
  await fs.writeFile(path.join(PAGES_DIR, htmlName), html, 'utf8');
  await fs.writeFile(path.join(PAGES_DIR, pngName), screenshot);
  const r = await query<{ id: string }>(
    `INSERT INTO scraper_pages (site_id, url, depth, html_path, screenshot_path, title)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [siteId, url, depth, htmlName, pngName, title]
  );
  await query(
    `UPDATE scraper_sites SET page_count = page_count + 1, updated_at = NOW() WHERE id = $1`,
    [siteId]
  );
  return r.rows[0].id;
}

async function runExtractor(page: Page, siteId: string, pageId: string, url: string): Promise<void> {
  try {
    const observations = isFacebook(url)
      ? await extractFacebook(page, url)
      : await genericListWalker(page);
    await persistObservations(pageId, siteId, observations);
  } catch (err) {
    // Extraction failures must never fail the crawl — the page is saved,
    // the HTML+screenshot can be re-mined by hand later.
    console.error(`[scraper] extractor failed for page ${pageId}:`, err);
  }
}

async function collectSameOriginLinks(page: Page, baseUrl: string): Promise<string[]> {
  const origin = new URL(baseUrl).origin;
  // ponytail: avoid pulling DOM lib into server tsconfig — use a typed cast
  // that playwright's runtime satisfies at evaluation time.
  const hrefs = await page.$$eval('a[href]', (anchors: { href: string }[]) =>
    anchors.map((a) => a.href).filter((h) => h.startsWith('http'))
  );
  const seen = new Set<string>();
  const out: string[] = [];
  for (const h of hrefs) {
    if (seen.has(h)) continue;
    seen.add(h);
    try {
      if (new URL(h).origin === origin) out.push(h);
    } catch { /* ignore malformed href */ }
  }
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
