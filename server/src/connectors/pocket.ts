// connectors/pocket.ts — Pocket CSV export (My Saves, file:// → /api/import/pocket).
//
// Pocket's export is a single CSV with header:
//   title,url,time_added,tags,status
// time_added is a Unix timestamp in seconds. tags is "tag1|tag2|tag3" pipe-joined.
// status is "unread" | "archive" | "deleted". We keep unread+archive as consumable
// bookmarks; deleted rows are skipped (the export includes them so re-import is
// idempotent rather than destructive).
//
// source_type = 'pocket_save' so drift detection picks up un-saves naturally
// (a bookmark deleted from Pocket just stops appearing in the next export).

import { query } from '../db/index.js';

export interface PocketRow {
  title: string;
  url: string;
  timeAdded: number | null;
  tags: string[];
  status: 'unread' | 'archive' | 'deleted';
}

export interface ParsedPocket {
  rows: PocketRow[];
  skippedDeleted: number;
  parseErrors: number;
}

// ponytail: hand-rolled CSV split. Pocket's export is a vanilla RFC 4180-ish CSV
// without quoted newlines; stdlib splits on newlines + handles "" doubling. Add
// a real parser if a feed ever needs escaped newlines.
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else { inQuotes = false; }
      } else {
        cur += ch;
      }
    } else {
      if (ch === ',') { out.push(cur); cur = ''; }
      else if (ch === '"') { inQuotes = true; }
      else { cur += ch; }
    }
  }
  out.push(cur);
  return out;
}

function rowStatus(raw: string): PocketRow['status'] {
  const s = raw.trim().toLowerCase();
  if (s === 'unread' || s === 'archive' || s === 'deleted') return s;
  return 'unread'; // default
}

export function parsePocketCsv(content: string): ParsedPocket {
  const text = content.replace(/^﻿/, ''); // strip UTF-8 BOM if present
  const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
  if (lines.length === 0) return { rows: [], skippedDeleted: 0, parseErrors: 0 };

  // Header check — be tolerant: skip the first line only if it literally has
  // "title" as the first column, otherwise treat line 1 as data.
  const startIdx = /^title\s*,\s*url/i.test(lines[0]!) ? 1 : 0;

  const rows: PocketRow[] = [];
  let skippedDeleted = 0;
  let parseErrors = 0;

  for (let i = startIdx; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]!);
    const [title, url, timeAdded, tags, status] = cells;
    if (!url) { parseErrors++; continue; }
    const st = rowStatus(status ?? '');
    if (st === 'deleted') { skippedDeleted++; continue; }
    const ts = timeAdded ? Number(timeAdded) : NaN;
    rows.push({
      title: (title ?? url).slice(0, 512),
      url,
      timeAdded: Number.isFinite(ts) ? Math.floor(ts) : null,
      tags: (tags ?? '').split('|').map((t) => t.trim()).filter(Boolean),
      status: st,
    });
  }

  return { rows, skippedDeleted, parseErrors };
}

export async function importPocketCsv(content: string): Promise<{ items: number; skippedDeleted: number }> {
  const parsed = parsePocketCsv(content);
  let items = 0;
  for (const r of parsed.rows) {
    try {
      // Pocket URLs are the only stable identifier — re-import upserts in place.
      await query(
        `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
         VALUES ($1, $2, 'pocket_save', $3, $4, 'consumable')
         ON CONFLICT (source_type, source_id) DO UPDATE SET
           title = EXCLUDED.title, url = EXCLUDED.url,
           metadata = EXCLUDED.metadata, kind = EXCLUDED.kind, updated_at = NOW()`,
        [
          r.title,
          r.url,
          r.url,
          JSON.stringify({
            timeAdded: r.timeAdded,
            tags: r.tags,
            status: r.status,
          }),
        ],
      );
      items++;
    } catch (e) {
      console.error(`[Pocket] ${r.url}:`, (e as Error).message);
    }
  }
  return { items, skippedDeleted: parsed.skippedDeleted };
}
