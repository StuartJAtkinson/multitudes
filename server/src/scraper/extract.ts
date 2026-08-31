// Generic DOM-tree list walker. Looks for repeating DOM patterns that look
// like "a card with a link, name, and image" — the shape of a follow list,
// a saved-list entry, a search result, etc. — and emits one observation
// per card.
//
// ponytail: heuristic. Real platforms have bespoke shapes; per-platform
// extractors in `./extractors/*.ts` can override the heuristic on
// domain match. The heuristic is the fallback that always runs.
import type { Page } from './browser.js';
import { query } from '../db/index.js';

export interface RawObservation {
  kind: 'follow' | 'saved' | 'like' | 'profile_meta';
  label: string;
  target_url: string | null;
  target_name: string | null;
  weight: number;
  raw: Record<string, unknown>;
}

export interface RawAnchor {
  href: string;
  text: string;
  parentTag: string;
  grandparentTag: string;
  className: string;
}

// Pure grouping step, kept outside the browser-side $$eval callback so it's
// testable in Node: groups anchors by (parent,grandparent,class) shape —
// anchors under similar DOM neighbourhoods are likely list items — drops
// groups too small to be a "list", then dedups by (href,text).
export function groupIntoObservations(anchors: RawAnchor[]): RawObservation[] {
  const byShape = new Map<string, RawAnchor[]>();
  for (const a of anchors) {
    const key = `${a.parentTag}|${a.grandparentTag}|${a.className}`;
    const list = byShape.get(key) ?? [];
    list.push(a);
    byShape.set(key, list);
  }
  const out: RawAnchor[] = [];
  for (const list of byShape.values()) {
    if (list.length < 3) continue;               // singletons + pairs aren't "lists"
    for (const a of list) {
      if (a.text.length < 2) continue;
      out.push(a);
    }
  }
  const seen = new Set<string>();
  const deduped = out.filter((o) => {
    const k = `${o.href}::${o.text}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return deduped.map((a) => ({
    kind: 'follow' as const,
    label: `Followed: ${a.text}`,
    target_url: a.href,
    target_name: a.text,
    weight: 1.0,
    raw: { href: a.href, text: a.text },
  }));
}

// Generic heuristic: walk the DOM, find groups of <a> elements that share
// a parent container shape, extract name + URL from each.
export async function genericListWalker(page: Page): Promise<RawObservation[]> {
  const anchors = await page.$$eval(
    'a[href]',
    (els: { href: string; textContent: string | null; className: string; parentElement: { tagName: string; parentElement: { tagName: string } | null } | null }[]) =>
      els.map((a) => ({
        href: a.href,
        text: (a.textContent ?? '').trim().slice(0, 200),
        parentTag: a.parentElement?.tagName ?? '',
        grandparentTag: a.parentElement?.parentElement?.tagName ?? '',
        className: a.className,
      }))
  );
  return groupIntoObservations(anchors);
}

// Pure statement-building step, kept outside persistObservations so it's
// testable without a DB: one 8-column placeholder group per observation,
// with $N indices kept in lockstep with the flattened values array.
export function buildObservationsInsert(
  pageId: string,
  siteId: string,
  observations: RawObservation[],
): { sql: string; values: unknown[] } {
  const values: unknown[] = [];
  const placeholders: string[] = [];
  for (const o of observations) {
    const i = values.length;
    placeholders.push(`($${i + 1},$${i + 2},$${i + 3},$${i + 4},$${i + 5},$${i + 6},$${i + 7},$${i + 8})`);
    values.push(pageId, siteId, o.kind, o.label, o.target_url, o.target_name, o.weight, JSON.stringify(o.raw));
  }
  return {
    sql: `INSERT INTO identity_observations
       (scraper_page_id, scraper_site_id, kind, label, target_url, target_name, weight, raw)
     VALUES ${placeholders.join(',')}`,
    values,
  };
}

// Write observations for a single page. Best-effort: a DB hiccup logs but
// doesn't fail the crawl.
export async function persistObservations(
  pageId: string,
  siteId: string,
  observations: RawObservation[],
): Promise<number> {
  if (observations.length === 0) return 0;
  const { sql, values } = buildObservationsInsert(pageId, siteId, observations);
  try {
    const r = await query(sql, values);
    return r.rowCount ?? 0;
  } catch (err) {
    console.error(`[scraper] persistObservations failed for page ${pageId}:`, err);
    return 0;
  }
}
