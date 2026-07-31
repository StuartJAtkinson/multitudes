// connectors/wallabag.ts — Wallabag JSON export (Settings → Export → JSON).
//
// Wallabag's JSON export is an array of article objects (not wrapped). Each
// row has: id (numeric), title, url, content (HTML — we keep a snippet),
// created_at, updated_at, is_starred, is_archived, tags[], annotations[].
//
// Two source types so the clusterer can distinguish "things I saved to read"
// (wallabag_entry, consumable) from "things I bookmarked" (wallabag_star).
// Wallabag's own distinction is `is_starred` — we mirror that here.
//
// source_id is the Wallabag id, which is stable across exports and re-imports.

import { query } from '../db/index.js';

export interface WallabagArticle {
  id: number;
  title: string;
  url: string;
  created_at?: string;
  updated_at?: string;
  is_starred?: boolean;
  is_archived?: boolean;
  tags?: Array<{ label?: string; slug?: string } | string>;
  content?: string;
  preview?: string;
  language?: string;
  mimetype?: string;
  reading_time?: number;
  annotations?: unknown[];
}

export interface ParsedWallabag {
  articles: WallabagArticle[];
  parseErrors: number;
}

function asTagList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const t of raw) {
    if (typeof t === 'string') out.push(t);
    else if (t && typeof t === 'object') {
      const obj = t as { label?: string; slug?: string };
      if (obj.label) out.push(obj.label);
      else if (obj.slug) out.push(obj.slug);
    }
  }
  return out;
}

// Strip HTML to a short plain-text preview. Greedy but bounded — Wallabag
// articles are typically 5-30kB of HTML and we only want the first paragraph.
function htmlToPreview(html: string, max = 280): string {
  if (!html) return '';
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

export function parseWallabagJson(content: string): ParsedWallabag {
  const parsed: unknown = JSON.parse(content);
  if (!Array.isArray(parsed)) {
    throw new Error('Expected a JSON array of Wallabag articles');
  }
  const articles: WallabagArticle[] = [];
  let parseErrors = 0;
  for (const raw of parsed) {
    if (!raw || typeof raw !== 'object') { parseErrors++; continue; }
    const a = raw as Record<string, unknown>;
    const id = typeof a.id === 'number' ? a.id : NaN;
    const url = typeof a.url === 'string' ? a.url : '';
    if (!Number.isFinite(id) || !url) { parseErrors++; continue; }
    articles.push({
      id,
      title: typeof a.title === 'string' ? a.title : url,
      url,
      created_at: typeof a.created_at === 'string' ? a.created_at : undefined,
      updated_at: typeof a.updated_at === 'string' ? a.updated_at : undefined,
      is_starred: a.is_starred === true,
      is_archived: a.is_archived === true,
      tags: asTagList(a.tags),
      content: typeof a.content === 'string' ? a.content : undefined,
      preview: typeof a.preview === 'string' ? a.preview : undefined,
      language: typeof a.language === 'string' ? a.language : undefined,
      mimetype: typeof a.mimetype === 'string' ? a.mimetype : undefined,
      reading_time: typeof a.reading_time === 'number' ? a.reading_time : undefined,
      annotations: Array.isArray(a.annotations) ? a.annotations : undefined,
    });
  }
  return { articles, parseErrors };
}

export async function importWallabagJson(content: string): Promise<{ items: number; stars: number }> {
  const parsed = parseWallabagJson(content);
  let items = 0;
  let stars = 0;
  for (const a of parsed.articles) {
    const sourceType = a.is_starred ? 'wallabag_star' : 'wallabag_entry';
    const description = a.preview ?? htmlToPreview(a.content ?? '') ?? null;
    try {
      await query(
        `INSERT INTO items (title, url, source_type, source_id, description, metadata, kind)
         VALUES ($1, $2, $3, $4, $5, $6, 'consumable')
         ON CONFLICT (source_type, source_id) DO UPDATE SET
           title = EXCLUDED.title, url = EXCLUDED.url,
           description = EXCLUDED.description, metadata = EXCLUDED.metadata,
           kind = EXCLUDED.kind, updated_at = NOW()`,
        [
          a.title.slice(0, 512),
          a.url,
          sourceType,
          String(a.id),
          description,
          JSON.stringify({
            createdAt: a.created_at,
            updatedAt: a.updated_at,
            archived: a.is_archived ?? false,
            starred: a.is_starred ?? false,
            tags: a.tags ?? [],
            language: a.language,
            readingTime: a.reading_time,
          }),
        ],
      );
      items++;
      if (a.is_starred) stars++;
    } catch (e) {
      console.error(`[Wallabag] ${a.id}:`, (e as Error).message);
    }
  }
  return { items, stars };
}
