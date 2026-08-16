// Persistent Chromium context — cookies + localStorage survive across server
// restarts, so you log in once per site and the next run picks up where the
// last left off.
//
// Profile dir lives at ~/.multitudes/browser-data by default; override with
// SCRAPER_DATA_DIR for tests.
//
// ponytail: headless is false because the user has to type credentials
// interactively. If we ever need unattended crawls (e.g. on the homelab)
// swap to xvfb-run or a virtual display.
import { chromium, type BrowserContext, type Page } from 'playwright';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';

const DATA_DIR = process.env.SCRAPER_DATA_DIR
  ?? path.join(os.homedir(), '.multitudes', 'browser-data');

let cached: BrowserContext | null = null;

export async function getBrowser(): Promise<BrowserContext> {
  if (cached) return cached;
  await fs.mkdir(DATA_DIR, { recursive: true });
  cached = await chromium.launchPersistentContext(DATA_DIR, {
    headless: false,
    viewport: { width: 1280, height: 800 },
  });
  return cached;
}

export async function closeBrowser(): Promise<void> {
  if (cached) {
    await cached.close();
    cached = null;
  }
}

// Re-export the Page type so callers don't need to import playwright directly.
export type { Page };
