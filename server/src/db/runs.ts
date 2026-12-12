// db/runs.ts — the import ledger: runs, events, and the two stamps every
// import leaves behind.
//
// This is the substrate a daily adjust stands on:
//
//   import_runs — what ran, when, over what, and how much moved
//   item_events — an append-only change log (added / removed / updated)
//   last_seen_at — "we observed it still there" (the drift window)
//   published_at / related_at — when the thing happened, and when you
//                                engaged with it
//
// Everything here is best-effort bookkeeping: an import must never fail
// because the ledger couldn't be written. Writes are wrapped so a ledger
// problem degrades to "no history this run", not "no import".

import { query } from './index.js';
import { deriveDates } from './dates.js';

export type RunStatus = 'running' | 'ok' | 'error';

export interface EventRow {
  source_type: string;
  source_id: string;
  item_id?: string | null;
  title?: string | null;
  event: 'added' | 'removed' | 'updated' | 'reappeared';
  detail?: Record<string, unknown>;
}

export interface RunCounts {
  added: number;
  removed: number;
  unchanged: number;
}

/** Open a run row. Returns its id, or null if the ledger write failed. */
export async function startRun(source: string, sourceTypes: string[]): Promise<string | null> {
  try {
    const { rows } = await query<{ id: string }>(
      `INSERT INTO import_runs (source, source_types, status)
       VALUES ($1, $2::text[], 'running')
       RETURNING id`,
      [source, sourceTypes],
    );
    return rows[0]?.id ?? null;
  } catch (e) {
    console.error('[runs] could not start run:', (e as Error).message);
    return null;
  }
}

export async function finishRun(
  runId: string | null,
  counts: RunCounts,
  status: RunStatus = 'ok',
  error?: string,
  note?: string,
): Promise<void> {
  if (!runId) return;
  try {
    await query(
      `UPDATE import_runs
       SET finished_at = NOW(), status = $2, added = $3, removed = $4, unchanged = $5, error = $6, note = $7
       WHERE id = $1`,
      [runId, status, counts.added, counts.removed, counts.unchanged, error ?? null, note ?? null],
    );
  } catch (e) {
    console.error('[runs] could not finish run:', (e as Error).message);
  }
}

/** Append change events. Batched so a big import doesn't do N round-trips. */
export async function recordEvents(runId: string | null, events: EventRow[]): Promise<void> {
  if (events.length === 0) return;
  try {
    const sourceTypes = events.map(e => e.source_type);
    const sourceIds = events.map(e => e.source_id);
    const itemIds = events.map(e => e.item_id ?? null);
    const titles = events.map(e => e.title ?? null);
    const kinds = events.map(e => e.event);
    const details = events.map(e => JSON.stringify(e.detail ?? {}));

    await query(
      `INSERT INTO item_events (run_id, source_type, source_id, item_id, title, event, detail)
       SELECT $1, t.source_type, t.source_id, t.item_id, t.title, t.event, t.detail::jsonb
       FROM unnest($2::text[], $3::text[], $4::uuid[], $5::text[], $6::text[], $7::text[])
            AS t(source_type, source_id, item_id, title, event, detail)`,
      [runId, sourceTypes, sourceIds, itemIds, titles, kinds, details],
    );
  } catch (e) {
    console.error('[runs] could not record events:', (e as Error).message);
  }
}

/**
 * Stamp "we saw it just now" on the rows the import carried forward. Only
 * rows touched at or after the cutoff count as seen — stamping the whole
 * source would claim that dropped items are still there.
 */
export async function stampSeen(sourceTypes: string[], cutoff: Date = new Date()): Promise<void> {
  if (sourceTypes.length === 0) return;
  try {
    await query(
      `UPDATE items SET last_seen_at = NOW()
       WHERE source_type = ANY($1::source_type[]) AND updated_at >= $2`,
      [sourceTypes, cutoff],
    );
  } catch (e) {
    console.error('[runs] could not stamp last_seen_at:', (e as Error).message);
  }
}

/**
 * Mine published_at / related_at out of metadata for items that don't have
 * them yet. Connectors already store the upstream dates; they just store
 * them under different names. Bounded, because this runs on every import and
 * the corpus is meant to be big.
 */
export async function applyDates(sourceTypes: string[], limit = 5000): Promise<number> {
  if (sourceTypes.length === 0) return 0;
  try {
    const { rows } = await query<{ id: string; metadata: Record<string, unknown> }>(
      `SELECT id, metadata FROM items
       WHERE source_type = ANY($1::source_type[])
         AND published_at IS NULL AND related_at IS NULL
         AND metadata IS NOT NULL AND metadata <> '{}'::jsonb
       LIMIT $2`,
      [sourceTypes, limit],
    );
    if (rows.length === 0) return 0;

    const ids: string[] = [];
    const published: (Date | null)[] = [];
    const related: (Date | null)[] = [];
    const estimated: boolean[] = [];
    for (const row of rows) {
      const d = deriveDates(row.metadata);
      ids.push(row.id);
      published.push(d.publishedAt ?? null);
      related.push(d.relatedAt ?? null);
      // The flag describes the date a date-filter would use: engagement
      // first, then publication.
      estimated.push(d.relatedAt ? !!d.relatedEstimated : !!d.publishedEstimated);
    }

    await query(
      `UPDATE items AS i
       SET published_at = d.published, related_at = d.related, date_estimated = d.estimated
       FROM unnest($1::uuid[], $2::timestamptz[], $3::timestamptz[], $4::boolean[])
            AS d(id, published, related, estimated)
       WHERE i.id = d.id`,
      [ids, published, related, estimated],
    );
    return rows.length;
  } catch (e) {
    console.error('[runs] could not apply dates:', (e as Error).message);
    return 0;
  }
}

/** Events since a cutoff — the input to a bounded daily re-cluster. */
export async function eventsSince(since: Date, limit = 5000): Promise<Array<{
  source_type: string;
  source_id: string;
  title: string | null;
  event: string;
  occurred_at: Date;
  detail: Record<string, unknown>;
}>> {
  const { rows } = await query<{
    source_type: string;
    source_id: string;
    title: string | null;
    event: string;
    occurred_at: Date;
    detail: Record<string, unknown>;
  }>(
    `SELECT source_type, source_id, title, event, occurred_at, detail
     FROM item_events
     WHERE occurred_at >= $1
     ORDER BY occurred_at DESC
     LIMIT $2`,
    [since, limit],
  );
  return rows;
}

/** The most recent completed run — where a daily adjust picks up from. */
export async function lastCompletedRun(): Promise<{ id: string; source: string; finished_at: Date } | null> {
  const { rows } = await query<{ id: string; source: string; finished_at: Date }>(
    `SELECT id, source, finished_at FROM import_runs
     WHERE status = 'ok' AND finished_at IS NOT NULL
     ORDER BY finished_at DESC LIMIT 1`,
  );
  return rows[0] ?? null;
}
