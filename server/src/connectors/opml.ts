// connectors/opml.ts — generic OPML 2.0 importer.
//
// Handles "subscriptions to follow" from any reader that exports OPML:
//   - RSS / Atom blog feeds (Feedly, Inoreader, NetNewsWire, Feedbin, etc.)
//   - YouTube channel OPML (Feedly's "Channels" export, Inoreader, etc.)
//   - Podcast apps (Pocket Casts, Overcast via OPML)
//
// We don't care about the feed type — every <outline type="rss"|"atom" …> is
// a subscription to follow. The clusterer + facet channels decide what to do
// with a YouTube channel vs a blog later. source_type = 'opml_subscription',
// kind = 'following'.
//
// XML parsing uses the stdlib: RegExp on a chunked outline tree is the
// standard small-parser approach. OPML is a 2-level structure (head + nested
// outlines) and the only attributes we read are xmlUrl / title / type /
// htmlUrl. ponytail: skip an XML library until a feed genuinely needs CDATA
// or entity decoding beyond the &amp;/&lt;/&gt;/&quot;/&apos; set.

import { query } from '../db/index.js';

export interface OpmlOutline {
  title: string;
  xmlUrl: string | null;
  htmlUrl: string | null;
  type: string | null;
  categories: string[];
}

export interface ParsedOpml {
  feeds: OpmlOutline[];
  parseErrors: number;
}

// ponytail: minimal XML attribute splitter. Handles the entities every OPML
// file actually uses; falls back to raw values for anything exotic (CDATA
// etc.) and the description field shows the raw value.
const ENTITY_DECODE: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (m, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    if (body.startsWith('#')) {
      const code = parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITY_DECODE[body] ?? m;
  });
}

function parseAttrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z_][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) {
    const name = m[1]!;
    const value = m[3] !== undefined ? m[3]! : m[4] ?? '';
    out[name] = decodeEntities(value);
  }
  return out;
}

// Walk the body once, left-to-right. Maintains a category stack that grows
// on folder opens and shrinks on closes; leaf outlines (with xmlUrl) emit
// one feed using the current stack as categories. Self-closing outlines
// count as a node but push no category (they're leaves, not folders).
//
// ponytail: tried a recursive walk first, but the outer iteration kept
// re-visiting outlines inside already-recursed subtrees (Foo showed up
// three times for one entry). One-pass stack-based parse avoids that.
function walkOutlines(body: string, out: OpmlOutline[], errors: { count: number }): void {
  const openRe = /<outline\b/gi;
  const closeRe = /<\/outline\s*>/gi;
  const categoryStack: string[] = [];
  let pos = 0;
  while (pos < body.length) {
    openRe.lastIndex = pos;
    closeRe.lastIndex = pos;
    const o = openRe.exec(body);
    const c = closeRe.exec(body);
    const oIdx = o?.index ?? Infinity;
    const cIdx = c?.index ?? Infinity;
    if (oIdx === Infinity && cIdx === Infinity) break;

    if (oIdx < cIdx) {
      // Parse the attrs of this outline so we can decide leaf vs folder.
      const start = oIdx;
      const afterTagName = start + o![0].length;
      const closeBracket = body.indexOf('>', afterTagName);
      if (closeBracket < 0) { errors.count++; break; }
      const tagText = body.slice(afterTagName, closeBracket);
      const isSelfClose = body[closeBracket - 1] === '/';
      const attrs = parseAttrs(tagText);
      const title = attrs.title || attrs.text || attrs.xmlUrl || '(untitled)';
      const xmlUrl = attrs.xmlUrl || null;
      const htmlUrl = attrs.htmlUrl || null;
      const type = attrs.type || null;

      if (xmlUrl) {
        // Leaf: emit a feed with the current folder path.
        out.push({ title, xmlUrl, htmlUrl, type, categories: [...categoryStack] });
      } else if (!isSelfClose) {
        // Folder: push its title for descendants.
        categoryStack.push(title);
      }
      // Self-closing folder (no xmlUrl, no children): just skip.

      pos = closeBracket + 1;
    } else {
      // Close: pop one folder level.
      if (categoryStack.length > 0) categoryStack.pop();
      pos = cIdx + c![0].length;
    }
  }
}

export function parseOpml(content: string): ParsedOpml {
  // Tolerate BOM + leading whitespace.
  const text = content.replace(/^﻿/, '').trim();
  const bodyMatch = text.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  if (!bodyMatch) return { feeds: [], parseErrors: 0 };
  const inner = bodyMatch[1] ?? '';
  const errors = { count: 0 };
  const feeds: OpmlOutline[] = [];
  walkOutlines(inner, feeds, errors);
  return { feeds, parseErrors: errors.count };
}

export async function importOpml(content: string): Promise<{ items: number; categories: number }> {
  const parsed = parseOpml(content);
  const distinctCategories = new Set<string>();
  let items = 0;
  for (const f of parsed.feeds) {
    // First folder name is a useful "topic" hint for the clusterer.
    for (const c of f.categories) if (c) distinctCategories.add(c);
    const isYouTube = (f.xmlUrl ?? '').includes('youtube.com') || f.type === 'atom' && (f.htmlUrl ?? '').includes('youtube.com');
    const sourceId = f.xmlUrl ?? f.htmlUrl ?? f.title;
    try {
      await query(
        `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
         VALUES ($1, $2, 'opml_subscription', $3, $4, 'following')
         ON CONFLICT (source_type, source_id) DO UPDATE SET
           title = EXCLUDED.title, url = EXCLUDED.url,
           metadata = EXCLUDED.metadata, kind = EXCLUDED.kind, updated_at = NOW()`,
        [
          f.title.slice(0, 512),
          f.xmlUrl ?? f.htmlUrl ?? f.title,
          sourceId,
          JSON.stringify({
            htmlUrl: f.htmlUrl,
            type: f.type,
            categories: f.categories,
            isYouTube,
          }),
        ],
      );
      items++;
    } catch (e) {
      console.error(`[OPML] ${f.title}:`, (e as Error).message);
    }
  }
  return { items, categories: distinctCategories.size };
}
