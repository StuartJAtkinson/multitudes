// Depth-N crawl at 3s throttle between actions. Saves raw HTML + screenshot
// per page under data/scraper-pages/.
//
// ponytail: throttle is per navigation, not per micro-interaction. Realistic
// per-page budget at depth 3 with 3s/cmd is 15-30min/site. Add a per-page
// timeout / retry budget when this proves out.
import path from 'node:path';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { getBrowser, type Page } from './browser.js';
import { query } from '../db/index.js';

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
    await navigateAndSave(page, siteId, url, 0);
    saved++;
    if (depth >= 2) {
      const links = await collectSameOriginLinks(page, url);
      const follow = links.slice(0, MAX_PAGES_PER_SITE(depth) - 1);
      for (const link of follow) {
        try {
          await navigateAndSave(page, siteId, link, 1);
          saved++;
        } catch (err) {
          console.error(`[scraper] follow-link failed ${link}:`, err);
        }
      }
    }
  } finally {
    await page.close();
  }
  return saved;
}

async function navigateAndSave(page: Page, siteId: string, url: string, depth: number): Promise<void> {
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
  await query(
    `INSERT INTO scraper_pages (site_id, url, depth, html_path, screenshot_path, title)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [siteId, url, depth, htmlName, pngName, title]
  );
  await query(
    `UPDATE scraper_sites SET page_count = page_count + 1, updated_at = NOW() WHERE id = $1`,
    [siteId]
  );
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
