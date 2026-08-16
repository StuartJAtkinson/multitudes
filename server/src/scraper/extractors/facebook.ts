// Facebook-specific extraction. Per the locked decision, the scraper
// targets *account activity through profile* (likes, friends, follows,
// saved) — NOT the news feed (`/`, `/stories`, `/watch`). The news feed
// has post-after-post shape that drowns out signal; the profile sub-pages
// surface structured lists.
//
// Sub-URLs we expand to when the user adds a facebook.com URL:
//   /me/likes       — pages the user has liked (high-signal identity anchor)
//   /me/friends     — friends list (relationship graph)
//   /me/following   — accounts the user follows (feed-source identity)
//   /me/saved       — saved items / collections
//   /me/checkins    — places visited (lower signal but cheap)
//
// Ponytail: only one platform-specific extractor. Add more under the
// same shape as platforms are exercised.
import type { Page } from '../browser.js';
import { genericListWalker, type RawObservation } from '../extract.js';

const FB_SUBPAGES = [
  '/me/likes',
  '/me/friends',
  '/me/following',
  '/me/saved',
  '/me/checkins',
] as const;

export function isFacebook(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === 'facebook.com' || h === 'www.facebook.com' || h === 'm.facebook.com';
  } catch { return false; }
}

export function facebookSubpages(baseUrl: string): string[] {
  const u = new URL(baseUrl);
  const origin = u.origin;
  return FB_SUBPAGES.map((p) => `${origin}${p}`);
}

// Facebook doesn't render meaningfully without JS. The DOM shape is
// roughly the generic walker shape once JS hydrates — so we run the
// generic walker, then refine with FB-specific page-title hints.
export async function extractFacebook(page: Page, url: string): Promise<RawObservation[]> {
  const base = await genericListWalker(page);
  const path = new URL(url).pathname;
  let kind: RawObservation['kind'] = 'follow';
  let labelPrefix = 'Followed';
  if (path.endsWith('/likes'))     { kind = 'like';   labelPrefix = 'Liked'; }
  else if (path.endsWith('/saved')){ kind = 'saved';  labelPrefix = 'Saved'; }
  else if (path.endsWith('/friends')) { kind = 'follow'; labelPrefix = 'Friend'; }
  return base.map((o) => ({
    ...o,
    kind,
    label: `${labelPrefix}: ${o.target_name ?? o.target_url ?? '?'}`,
  }));
}
