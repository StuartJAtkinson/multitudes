// db/dates.ts — mine a usable date out of whatever metadata a connector
// happened to store.
//
// Connectors disagree about key names: GitHub writes created_at, Bluesky
// writes indexedAt, Pocket writes timeAdded, Chrome writes date_added, the
// Horizon importer writes savedAt / visitedAt. Rather than edit thirteen
// connectors to agree, the temporal layer reads what is already there and
// maps it onto two questions:
//
//   published_at — when did the THING happen?
//   related_at   — when did I engage with it?
//
// The distinction matters for a date-filtered analysis. "Repos created in
// 2015" is a fact about the world; "repos I starred in 2026" is a fact about
// me, and it is the one that tells you which facet was forming when.
//
// Pure functions — no DB — so they can be tested directly.

export interface DerivedDates {
  publishedAt?: Date;
  relatedAt?: Date;
  publishedEstimated?: boolean;
  relatedEstimated?: boolean;
}

// ── Relative timestamps ────────────────────────────────────────────────────
// Ported from socialMediaArchiver's youtube_community connector.
//
// Standing instruction (Stuart, 2026-09-11): absolute dates only, never
// relative. A relative date is resolved against the moment we saw it and
// flagged as estimated — "1 month ago" is a month-wide claim, not a day.
// An unrecognised string resolves to nothing rather than a guess: an empty
// date is honest, a wrong one is not.
const UNIT_DAYS: Record<string, number> = {
  second: 1 / 86400,
  minute: 1 / 1440,
  hour: 1 / 24,
  day: 1,
  week: 7,
  month: 30.436875, // calendar average
  year: 365.2425, // calendar average
};

const RELATIVE_RE =
  /^\s*(?:edited\s+)?(\d+|a|an|one)\s+(second|minute|hour|day|week|month|year)s?\s+ago(?:\s*\(edited\))?\s*$/i;

export interface ResolvedTimestamp {
  iso: string;
  estimated: boolean;
}

export function resolveRelativeTimestamp(value: unknown, now: Date = new Date()): ResolvedTimestamp {
  if (typeof value !== 'string' || !value.trim()) return { iso: '', estimated: false };
  const m = RELATIVE_RE.exec(value.trim());
  if (!m) return { iso: '', estimated: false };

  const countRaw = (m[1] ?? '').toLowerCase();
  const count =
    countRaw === 'a' || countRaw === 'an' || countRaw === 'one' ? 1 : Number.parseInt(countRaw, 10);
  const days = UNIT_DAYS[(m[2] ?? '').toLowerCase()];
  if (!Number.isFinite(count) || days === undefined) return { iso: '', estimated: false };

  const resolved = new Date(now.getTime() - days * count * 86_400_000);
  return { iso: resolved.toISOString(), estimated: true };
}

// Keys that mean "when I engaged", most specific first.
const RELATED_KEYS = [
  'related_at',
  'starred_at',
  'followed_at',
  'subscribed_at',
  'joined_at',
  'indexedAt',
  'indexed_at',
  'date_added',
  'dateAdded',
  'timeAdded',
  'added_time',
  'addedAt',
  'savedAt',
  'saved_at',
  'visitedAt',
  'visited_at',
  'liked_at',
  'likedAt',
  'bookmarked_at',
  'bookmarkedAt',
  'created_utc',
  'publishedAt',
  'published_at',
];

// Keys that mean "when the thing itself happened", most specific first.
const PUBLISHED_KEYS = [
  'published_at',
  'publishedAt',
  'release_date',
  'releaseDate',
  'released_at',
  'releasedAt',
  'created_at',
  'createdAt',
  'creation_date',
  'creationDate',
  'upload_date',
  'uploadDate',
  'timestamp',
  'date',
  'time',
  'updated_at',
  'updatedAt',
];

interface ParsedDate {
  date: Date;
  estimated: boolean;
}

function parseDate(v: unknown): ParsedDate | undefined {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : { date: v, estimated: false };
  if (typeof v === 'number') {
    // Unix seconds vs milliseconds: anything below ~2001 in ms is seconds.
    const ms = v < 1e11 ? v * 1000 : v;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : { date: d, estimated: false };
  }
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const d = new Date(v);
  if (!Number.isNaN(d.getTime())) return { date: d, estimated: false };
  const rel = resolveRelativeTimestamp(v);
  return rel.iso ? { date: new Date(rel.iso), estimated: true } : undefined;
}

/** First parseable date among `keys`, in order. */
function firstDate(metadata: Record<string, unknown>, keys: string[]): ParsedDate | undefined {
  for (const k of keys) {
    if (!(k in metadata)) continue;
    const d = parseDate(metadata[k]);
    if (!d) continue;
    // Convention: a connector that resolved a relative date says so next to
    // it — { created_at: '...', created_atEstimated: true }. "1 month ago" is
    // a month-wide claim, not a day.
    const flagged = metadata[`${k}Estimated`] === true;
    return { date: d.date, estimated: d.estimated || flagged };
  }
  return undefined;
}

/** Any ISO-ish date string anywhere in the metadata — the last resort. */
function anyDate(metadata: Record<string, unknown>): ParsedDate | undefined {
  for (const v of Object.values(metadata)) {
    if (typeof v === 'string' && /\d{4}-\d{2}-\d{2}/.test(v)) {
      const d = parseDate(v);
      if (d) return d;
    }
  }
  return undefined;
}

export function deriveDates(metadata: unknown): DerivedDates {
  const out: DerivedDates = {};
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return out;
  const m = metadata as Record<string, unknown>;

  const related = firstDate(m, RELATED_KEYS);
  const published = firstDate(m, PUBLISHED_KEYS);

  // A key can be both (publishedAt is in both lists). If they landed on the
  // same instant, the engagement reading wins — that is what a facet
  // history is told in.
  if (related && published && related.date.getTime() === published.date.getTime()) {
    out.relatedAt = related.date;
    out.relatedEstimated = related.estimated;
  } else {
    if (related) {
      out.relatedAt = related.date;
      out.relatedEstimated = related.estimated;
    }
    if (published) {
      out.publishedAt = published.date;
      out.publishedEstimated = published.estimated;
    }
  }

  if (!out.relatedAt && !out.publishedAt) {
    const any = anyDate(m);
    if (any) {
      out.relatedAt = any.date;
      out.relatedEstimated = any.estimated;
    }
  }

  return out;
}

/** The date an item is "about", for a date filter: engagement first. */
export function effectiveDate(
  relatedAt: Date | null | undefined,
  publishedAt: Date | null | undefined,
  firstSeenAt: Date | null | undefined,
): Date | null {
  return relatedAt ?? publishedAt ?? firstSeenAt ?? null;
}
