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

function parseDate(v: unknown): Date | undefined {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v;
  if (typeof v === 'number') {
    // Unix seconds vs milliseconds: anything below ~2001 in ms is seconds.
    const ms = v < 1e11 ? v * 1000 : v;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** First parseable date among `keys`, in order. */
function firstDate(metadata: Record<string, unknown>, keys: string[]): Date | undefined {
  for (const k of keys) {
    if (!(k in metadata)) continue;
    const d = parseDate(metadata[k]);
    if (d) return d;
  }
  return undefined;
}

/** Any ISO-ish date string anywhere in the metadata — the last resort. */
function anyDate(metadata: Record<string, unknown>): Date | undefined {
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
  if (related && published && related.getTime() === published.getTime()) {
    out.relatedAt = related;
  } else {
    if (related) out.relatedAt = related;
    if (published) out.publishedAt = published;
  }

  if (!out.relatedAt && !out.publishedAt) {
    const any = anyDate(m);
    if (any) out.relatedAt = any;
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
