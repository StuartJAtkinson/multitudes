// Per-site login gate. Opens the URL in a fresh tab, then blocks until the
// user signals "I'm in" via POST /api/scraper/sites/:id/login-complete.
//
// Two exit paths resolve the wait: the explicit signal (production path),
// or a 1s DB-poll that bails when the site is deleted or marked failed
// (safety net for cancel-via-DELETE and stuck-row recovery).
import { getBrowser, type Page } from './browser.js';
import { query } from '../db/index.js';

const waiters = new Map<string, () => void>();

export function signalLoginComplete(siteId: string): void {
  waiters.get(siteId)?.();
}

export async function waitForLogin(siteId: string, url: string): Promise<void> {
  const ctx = await getBrowser();
  const page: Page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });

    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };

      waiters.set(siteId, finish);

      void (async () => {
        while (!done) {
          await new Promise((r) => setTimeout(r, 1000));
          if (done) return;
          try {
            const r = await query<{ status: string }>(
              `SELECT status FROM scraper_sites WHERE id = $1`,
              [siteId]
            );
            if (r.rows.length === 0 || r.rows[0].status === 'failed') {
              finish();
              return;
            }
          } catch { /* DB hiccup — keep polling */ }
        }
      })();
    });
  } finally {
    waiters.delete(siteId);
    await page.close();
  }
}
