// connectors/rss.ts — RSS/Atom feed reader.
//
// Ported from socialMediaArchiver's `connectors/rss.py` + `core/feeds.py`.
//
// Why this exists: the OPML importer records the feeds you subscribe to but
// never fetched them, so a subscription list was a list of URLs and nothing
// else. This closes that loop — import your OPML, then fetch the feeds and
// their posts land in the corpus with real publication dates.
//
// One connector covers every feed: blog RSS, Atom, YouTube channel `.rss`
// endpoints, Reddit `.rss`, Substack, Hacker News. The parser is regex-based,
// matching connectors/opml.ts — no XML dependency for the format subset that
// feeds actually use.
//
// ponytail: no XML library. Feeds in the wild use CDATA, entities and a
// couple of namespaces, all handled below. When to upgrade: a feed that
// needs real XML parsing (nested RSS modules, RelaxNG validation).

import { query } from '../db/index.js';
import { resolveRelativeTimestamp } from '../db/dates.js';

export interface FeedEntry {
  id: string;
  title: string;
  url: string;
  summary: string;
  /** ISO 8601 when we could date the entry. */
  publishedAt?: string;
  /** True when the date came from a relative string ("1 month ago"). */
  publishedEstimated: boolean;
  author?: string;
  categories: string[];
  enclosure?: { url: string; type?: string; length?: number };
}

export interface ParsedFeed {
  title: string;
  link: string;
  entries: FeedEntry[];
  parseErrors: number;
}

// ── XML helpers ─────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (m, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    if (body.startsWith('#')) {
      const code = parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[body] ?? m;
  });
}

/** Strip a CDATA wrapper, if present, and decode entities. */
function text(raw: string): string {
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(raw.trim());
  const body = cdata ? cdata[1]! : raw;
  return decodeEntities(body).trim();
}

/** First capture group of a tag, CDATA-aware. */
function tag(block: string, name: string): string | undefined {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i');
  const m = re.exec(block);
  return m ? text(m[1]!) : undefined;
}

/** An attribute value from the first matching tag. */
function attr(block: string, name: string, tagName: string): string | undefined {
  const re = new RegExp(`<${tagName}\\b[^>]*\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i');
  const m = re.exec(block);
  return m ? decodeEntities(m[1]!).trim() : undefined;
}

// ── Parsing ─────────────────────────────────────────────────────────────────

/** The date an entry was published, from whichever field the feed uses. */
function entryDate(block: string): { iso?: string; estimated: boolean } {
  for (const field of ['pubDate', 'dc:date', 'published', 'updated', 'date']) {
    const raw = tag(block, field);
    if (!raw) continue;
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return { iso: parsed.toISOString(), estimated: false };
    const rel = resolveRelativeTimestamp(raw);
    if (rel.iso) return { iso: rel.iso, estimated: true };
  }
  return { estimated: false };
}

export function parseFeed(xml: string): ParsedFeed {
  const doc = xml.replace(/^﻿/, '');
  const isAtom = /<feed[\s>]/i.test(doc);
  const itemRe = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;

  // The feed's own title/link live in <channel> (RSS) or <feed> (Atom).
  const header = isAtom ? doc : (/<channel\b[^>]*>([\s\S]*?)<\/channel>/i.exec(doc)?.[1] ?? doc);
  const feedTitle = tag(header, 'title') ?? '';
  const feedLink = isAtom
    ? attr(header, 'href', 'link') ?? tag(header, 'id') ?? ''
    : tag(header, 'link') ?? '';

  const entries: FeedEntry[] = [];
  let parseErrors = 0;
  const seen = new Set<string>();

  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(doc)) !== null) {
    const block = m[1]!;
    const title = tag(block, 'title') ?? '';
    const link = isAtom ? attr(block, 'href', 'link') ?? '' : tag(block, 'link') ?? '';
    const summary =
      tag(block, 'content:encoded') ??
      tag(block, 'content') ??
      tag(block, 'description') ??
      tag(block, 'summary') ??
      '';

    const id = tag(block, 'guid') ?? tag(block, 'id') ?? link ?? title;
    if (!id) { parseErrors++; continue; }
    if (seen.has(id)) continue;
    seen.add(id);

    const { iso, estimated } = entryDate(block);
    const categories: string[] = [];
    const catRe = /<category\b[^>]*>([\s\S]*?)<\/category>|<category\b[^>]*\bterm\s*=\s*["']([^"']*)["']/gi;
    let c: RegExpExecArray | null;
    while ((c = catRe.exec(block)) !== null) {
      const v = text(c[1] ?? c[2] ?? '');
      if (v) categories.push(v);
    }

    const enclosureUrl = attr(block, 'url', 'enclosure');
    entries.push({
      id,
      title,
      url: link,
      summary,
      publishedAt: iso,
      publishedEstimated: estimated,
      author: tag(block, 'dc:creator') ?? tag(block, 'author'),
      categories,
      enclosure: enclosureUrl
        ? { url: enclosureUrl, type: attr(block, 'type', 'enclosure'), length: Number(attr(block, 'length', 'enclosure')) || undefined }
        : undefined,
    });
  }

  return { title: feedTitle, link: feedLink, entries, parseErrors };
}

// ── Import ──────────────────────────────────────────────────────────────────

async function storeFeed(feed: ParsedFeed, feedUrl: string): Promise<number> {
  let items = 0;
  for (const e of feed.entries) {
    if (!e.title && !e.summary) continue;
    try {
      await query(
        `INSERT INTO items (title, url, source_type, source_id, description, metadata, kind, published_at, date_estimated)
         VALUES ($1, $2, 'rss_entry', $3, $4, $5::jsonb, 'consumable', $6, $7)
         ON CONFLICT (source_type, source_id) DO UPDATE SET
           title = EXCLUDED.title, url = EXCLUDED.url, description = EXCLUDED.description,
           metadata = EXCLUDED.metadata,
           published_at = COALESCE(EXCLUDED.published_at, items.published_at),
           date_estimated = EXCLUDED.date_estimated OR items.date_estimated,
           updated_at = NOW()`,
        [
          (e.title || e.summary).slice(0, 512),
          e.url || feedUrl,
          e.id,
          e.summary || null,
          JSON.stringify({
            publishedAt: e.publishedAt ?? null,
            publishedEstimated: e.publishedEstimated,
            author: e.author ?? null,
            categories: e.categories,
            enclosure: e.enclosure ?? null,
            feedTitle: feed.title,
            feedUrl,
          }),
          e.publishedAt ?? null,
          e.publishedEstimated,
        ],
      );
      items++;
    } catch (err) {
      console.error(`[RSS] ${e.title}:`, (err as Error).message);
    }
  }
  return items;
}

/** Fetch and ingest a single feed URL. */
export async function importFeed(url: string): Promise<{ items: number; feed: string }> {
  const res = await fetch(url, { headers: { 'user-agent': 'multitudes/1.0 (+feed reader)' } });
  if (!res.ok) throw new Error(`Feed ${url} returned ${res.status}`);
  const feed = parseFeed(await res.text());
  const items = await storeFeed(feed, url);
  return { items, feed: feed.title || url };
}

/**
 * Fetch every feed recorded by an OPML import. This is the loop-closer: the
 * subscription list becomes actual content.
 */
export async function importSubscribedFeeds(): Promise<{
  feeds: number;
  items: number;
  failed: string[];
}> {
  const { rows } = await query<{ source_id: string; url: string }>(
    `SELECT source_id, url FROM items WHERE source_type = 'opml_subscription' ORDER BY source_id`,
  );

  let items = 0;
  let feeds = 0;
  const failed: string[] = [];
  for (const row of rows) {
    const url = row.url;
    if (!url || !/^https?:/i.test(url)) continue;
    try {
      const r = await importFeed(url);
      items += r.items;
      feeds++;
    } catch (e) {
      failed.push(`${url}: ${(e as Error).message}`);
    }
  }
  return { feeds, items, failed };
}
