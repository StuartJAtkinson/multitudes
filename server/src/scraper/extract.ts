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

// Generic heuristic: walk the DOM, find groups of <a> elements that share
// a parent container shape, extract name + URL from each.
export async function genericListWalker(page: Page): Promise<RawObservation[]> {
  return page.$$eval('a[href]', (anchors: { href: string; textContent: string | null; className: string; parentElement: { tagName: string; parentElement: { tagName: string } | null } | null }[]) => {
    // group anchors by their (grandparent,parent) shape — anchors under
    // similar DOM neighbourhoods are likely list items.
    const byShape = new Map<string, typeof anchors>();
    for (const a of anchors) {
      const p = a.parentElement;
      const gp = p?.parentElement;
      const key = `${p?.tagName ?? ''}|${gp?.tagName ?? ''}|${a.className}`;
      const list = byShape.get(key) ?? [];
      list.push(a);
      byShape.set(key, list);
    }
    const out: { href: string; text: string }[] = [];
    for (const list of byShape.values()) {
      if (list.length < 3) continue;            // singletons + pairs aren't "lists"
      for (const a of list) {
        const text = (a.textContent ?? '').trim().slice(0, 200);
        if (text.length < 2) continue;
        out.push({ href: a.href, text });
      }
    }
    // Dedup by (href, text)
    const seen = new Set<string>();
    return out.filter((o) => {
      const k = `${o.href}::${o.text}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }).then((items) =>
    items.map((i) => ({
      kind: 'follow' as const,
      label: `Followed: ${i.text}`,
      target_url: i.href,
      target_name: i.text,
      weight: 1.0,
      raw: { href: i.href, text: i.text },
    }))
  );
}

// Write observations for a single page. Best-effort: a DB hiccup logs but
// doesn't fail the crawl.
export async function persistObservations(
  pageId: string,
  siteId: string,
  observations: RawObservation[],
): Promise<number> {
  if (observations.length === 0) return 0;
  const values: unknown[] = [];
  const placeholders: string[] = [];
  for (const o of observations) {
    const i = values.length;
    placeholders.push(`($${i + 1},$${i + 2},$${i + 3},$${i + 4},$${i + 5},$${i + 6},$${i + 7},$${i + 8})`);
    values.push(pageId, siteId, o.kind, o.label, o.target_url, o.target_name, o.weight, JSON.stringify(o.raw));
  }
  try {
    const r = await query(
      `INSERT INTO identity_observations
         (scraper_page_id, scraper_site_id, kind, label, target_url, target_name, weight, raw)
       VALUES ${placeholders.join(',')}`,
      values
    );
    return r.rowCount ?? 0;
  } catch (err) {
    console.error(`[scraper] persistObservations failed for page ${pageId}:`, err);
    return 0;
  }
}
