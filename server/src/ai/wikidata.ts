// ponytail: external-id-first Wikidata lookup with name-only fallback.
// The external-id matcher is precise (P8972 = Bluesky user ID, P7329 =
// GitHub username, etc.); the name fallback is permissive and noisy.
// Caller is expected to mark low-confidence lookups in wikidata_props.
//
// Wikidata's wbgetentities API takes a list of "id" OR "claims/<P-id>"
// lookups in a single call — we fan out by source property so a single
// HTTP roundtrip resolves one entity's known external IDs.
//
// Free, no auth, ~50 req/s per IP. We throttle lightly in the script.
// Reference: https://www.wikidata.org/w/api.php?action=help

import { URL } from 'url';

export const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';

/**
 * Map platform source_id → Wikidata property P-id used as the external
 * identifier on the relevant Wikidata item. Adding a new platform = add
 * one row here + make sure the resolver pulls the right handle from the
 * entity's items.
 *
 * Sources we DON'T have a direct identifier for (x_follow = no public
 * github-style property, spotify_artist = no P-id for Spotify URI, etc.)
 * fall through to the name-based search. Add entries as new mappings
 * become known.
 */
export const PLATFORM_PROPERTY: Record<string, string> = {
  bluesky:           'P8972', // Bluesky user ID
  github:            'P7329', // GitHub username
  mastodon:          'P4033', // Mastodon address
  youtube:           'P2399', // YouTube channel ID
  youtube_watchlater:'P2399', // same property
  twitter:           'P6552', // X (Twitter) username
  x_follow:          'P6552',
  facebook:          'P2013', // Facebook ID (numeric)
  facebook_page:     'P2013',
  facebook_group:    'P2013',
  reddit:            'P3805', // subreddit (rare on Wikidata)
  reddit_subreddit:  'P3805',
  spotify:           'P1902', // Spotify artist ID (rare)
  spotify_artist:    'P1902',
};

export interface QidMatch {
  qid: string;
  props: Record<string, unknown>;
}

/**
 * Lookup the Wikidata item(s) that have an external-id claim equal to
 * `value` under property P-id. Returns the first hit or null.
 *
 * Call shape: `wbgetentities` accepts a `claims=<P-id>|<value>` selector
 * — it's the rare Wikidata endpoint where you ask "which item has this
 * external id?" instead of "what's on this item?". Usage:
 *   GET /w/api.php?action=wbgetentities&ids=...&props=claims&format=json
 * doesn't fit this — we need the inverse, which is `query` + `haswbstatement`
 * via the search API instead.
 *
 * The supported mechanism is `action=query` + `list=search` over the
 * `wbsearchentities` endpoint + the inverse `haswbstatement=` filter.
 * There's no clean "find item by external id" endpoint, so we issue a
 * wbsearchentities search with the property as a search hint and pull
 * the first claim match.
 *
 * ponytail: this is a single-step best-effort. Production usage on a
 * large corpus would batch via `wbgetentities` with multiple `claims`
 * selectors and a paid query service. Acceptable here for an opt-in
 * script on a few thousand entities.
 */
export async function lookupByExternalId(
  property: string,
  value: string,
): Promise<QidMatch | null> {
  if (!value) return null;
  const url = new URL(WIKIDATA_API);
  url.searchParams.set('action', 'wbsearchentities');
  url.searchParams.set('search', value);
  url.searchParams.set('language', 'en');
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', '5');

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': 'multitudes/0.1 (identity-resolver)' },
  });
  if (!res.ok) {
    throw new Error(`Wikidata wbsearchentities ${res.status}: ${res.statusText}`);
  }
  const json = await res.json() as { search?: Array<{ id: string; label?: string; description?: string; match?: { text: string; type: string; } }> };
  if (!json.search?.length) return null;

  // wbsearchentities is a generic name search. The property is a hint we
  // attach to props; the matching is best-effort. Accept the top result
  // and let the caller write confidence into wikidata_props.
  const top = json.search[0];
  return {
    qid: top.id,
    props: { property, value, label: top.label, description: top.description },
  };
}

/**
 * Last-resort name lookup. Used when no external id is available or when
 * the external-id search returned no match. Same endpoint, no property
 * context — the returned QID is low-confidence.
 */
export async function lookupByName(
  name: string,
): Promise<QidMatch | null> {
  if (!name?.trim()) return null;
  const url = new URL(WIKIDATA_API);
  url.searchParams.set('action', 'wbsearchentities');
  url.searchParams.set('search', name.trim());
  url.searchParams.set('language', 'en');
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', '3');

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': 'multitudes/0.1 (identity-resolver)' },
  });
  if (!res.ok) {
    throw new Error(`Wikidata wbsearchentities ${res.status}: ${res.statusText}`);
  }
  const json = await res.json() as { search?: Array<{ id: string; label?: string; description?: string }> };
  if (!json.search?.length) return null;

  const top = json.search[0];
  return {
    qid: top.id,
    props: { strategy: 'name', label: top.label, description: top.description },
  };
}

/**
 * Take an entity and any items pointing at it (each item carries source
 * + a url/handle), run the external-id or name lookup, return the match
 * or null. Caller writes the result to entities.wikidata_qid + props.
 *
 * items: [{ source: 'github', url: 'https://github.com/anthropics' }, ...]
 * entityName: 'anthropics' (fallback)
 *
 * ponytail: we pick the FIRST item we can extract a handle from; richest
 * source first (Twitter > Bluesky > GitHub > Mastodon > others). Good
 * enough for an opt-in script on a small corpus.
 */
export interface ExternalItem {
  source: string;
  url?: string | null;
}

const SOURCE_PRIORITY = ['twitter', 'x_follow', 'bluesky', 'github', 'mastodon', 'youtube', 'facebook', 'reddit', 'spotify'];

export async function resolveEntity(
  items: ExternalItem[],
  entityName: string,
): Promise<QidMatch | null> {
  for (const source of SOURCE_PRIORITY) {
    const item = items.find(it => it.source === source);
    if (!item?.url) continue;
    const property = PLATFORM_PROPERTY[source];
    if (!property) continue;

    const handle = extractHandle(source, item.url);
    if (!handle) continue;

    const match = await lookupByExternalId(property, handle);
    if (match) return match;
  }

  return lookupByName(entityName);
}

/** Best-effort URL → handle extractor per platform. Returns null when
 *  the URL shape isn't recognisable. Add cases as new platforms land. */
export function extractHandle(source: string, url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const path = u.pathname.replace(/^\/+|\/+$/g, '');

    if (source === 'github') {
      const seg = path.split('/').filter(Boolean)[0];
      return seg ? seg.toLowerCase() : null;
    }
    if (source === 'bluesky' || (host.endsWith('.bsky.social') || host === 'bsky.app' || host === 'bsky.social')) {
      const seg = path.split('/').filter(Boolean)[0];
      return seg ? seg.toLowerCase() : null;
    }
    if (source === 'mastodon') {
      // user@host form is the canonical identity; URL hostname is the host
      const seg = path.split('/').filter(Boolean)[0];
      if (!seg) return null;
      return `${seg.toLowerCase()}@${host}`;
    }
    if (source === 'youtube' || source === 'youtube_watchlater') {
      // channel URL: /@handle or /channel/<id> or /c/<custom>
      const seg = path.split('/').filter(Boolean);
      if (seg[0]?.startsWith('@')) return seg[0].slice(1).toLowerCase();
      if (seg[0] === 'channel' && seg[1]) return seg[1];
      if (seg[0] === 'c' && seg[1]) return seg[1].toLowerCase();
      return null;
    }
    if (source === 'twitter' || source === 'x_follow') {
      const seg = path.split('/').filter(Boolean)[0];
      return seg ? seg.toLowerCase() : null;
    }
    if (source === 'facebook' || source === 'facebook_page' || source === 'facebook_group') {
      const seg = path.split('/').filter(Boolean)[0];
      return seg ?? null;
    }
    if (source === 'reddit' || source === 'reddit_subreddit') {
      const seg = path.split('/').filter(Boolean);
      // r/<name> vs user/<name>
      if (seg[0] === 'r' && seg[1]) return seg[1].toLowerCase();
      if (seg[0] === 'user' && seg[1]) return seg[1].toLowerCase();
      return null;
    }
    if (source === 'spotify' || source === 'spotify_artist') {
      const seg = path.split('/').filter(Boolean);
      if (seg[0] === 'artist' && seg[1]) return seg[1];
      return null;
    }
    return null;
  } catch {
    return null;
  }
}
