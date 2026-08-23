// Per-site login gate. Opens the URL in a fresh tab, then blocks until the
// user signals "I'm in" via POST /api/scraper/sites/:id/login-complete.
//
// Three exit paths resolve the wait: the explicit signal (production path),
// a 1s DB-poll that bails when the site is deleted or marked failed (safety
// net for cancel-via-DELETE and stuck-row recovery), and a hard timeout.
//
// The timeout matters now that the worker pool is >1: a login nobody ever
// answers used to poll the DB once a second forever AND hold its worker, so
// one unattended site could park a slot for the life of the process. On
// timeout the site is left `queued` so it comes round again rather than
// being lost.
import { getBrowser, type Page } from './browser.js';
import { query } from '../db/index.js';

const LOGIN_TIMEOUT_MS = Math.max(
  30_000,
  Number(process.env.SCRAPER_LOGIN_TIMEOUT_MS ?? 15 * 60_000) || 15 * 60_000
);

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
      let timer: ReturnType<typeof setTimeout>;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };

      waiters.set(siteId, finish);

      timer = setTimeout(() => {
        if (done) return;
        console.warn(
          `[scraper] login for site ${siteId} not completed within ` +
          `${Math.round(LOGIN_TIMEOUT_MS / 1000)}s — re-queueing`
        );
        void query(
          `UPDATE scraper_sites SET status = 'queued', updated_at = NOW()
           WHERE id = $1 AND status = 'needs_login'`,
          [siteId]
        ).catch(() => { /* best effort — the poll below still frees the wait */ });
        finish();
      }, LOGIN_TIMEOUT_MS);
      if (typeof timer.unref === 'function') timer.unref();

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
