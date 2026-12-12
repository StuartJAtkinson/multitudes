// ai/drift.ts — diff a per-source_type set of item rows before and after a
// re-import. The data model is the existing UNIQUE(source_type, source_id):
// whatever the upstream no longer reports disappears from the snapshot vs
// the current set, and whatever it newly reports appears. The function is
// pure so the runnable check in scripts/check-drift.ts can exercise it
// without the DB.
//
// SAMPLE_LIMIT keeps the response payload bounded when an upstream empties
// out (e.g. unstarred-everything on GitHub); the full diff is available via
// the per-source endpoint if a user wants to drill in.

import { query } from '../db/index.js';
import { startRun, finishRun, recordEvents, stampSeen, applyDates, type EventRow } from '../db/runs.js';

export const SAMPLE_LIMIT = 25;

export interface DriftRecord {
  id: string;
  title: string;
  url: string;
  source_type: string;
  source_id: string;
  updated_at: string;
}

export interface DriftResult {
  totalBefore: number;
  totalAfter: number;
  added: number;
  removed: number;
  unchanged: number;
  // Bounded preview rows for the toast. Use the per-source endpoint to see
  // the full list when the user cares.
  sampleAdded: DriftRecord[];
  sampleRemoved: DriftRecord[];
}

export interface DriftOptions {
  sourceTypes?: string[]; // when omitted, drift covers every source_type the user has
}

// Pure: diff two id-set maps. Used by the runnable check.
export function computeDrift(
  before: Map<string, Set<string>>,
  after: Map<string, Set<string>>,
): { added: number; removed: number; unchanged: number } {
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  const types = new Set<string>([...before.keys(), ...after.keys()]);
  for (const t of types) {
    const b = before.get(t) ?? new Set();
    const a = after.get(t) ?? new Set();
    for (const id of a) if (!b.has(id)) added++;
    for (const id of b) if (!a.has(id)) removed++;
    for (const id of a) if (b.has(id)) unchanged++;
  }
  return { added, removed, unchanged };
}

interface SnapshotRow {
  source_type: string;
  source_id: string;
  id: string;
  title: string;
  url: string;
  updated_at: Date;
}

/**
 * Split the imported sources' rows into "the import carried these forward"
 * (updated_at at or after the run's cutoff) and "these were left behind"
 * (older). No connector deletes rows it no longer sees, so a row left
 * behind is one the upstream dropped.
 *
 * ponytail: this reads the imported sources' rows in full, like the drift
 * snapshots around it. That is O(corpus) per import and will need to become
 * incremental (only rows touched since the last run) before the corpus gets
 * really big — filed as a follow-up, not a blocker.
 */
async function carriedRows(
  sourceTypes: string[],
  cutoff: Date,
): Promise<{ seen: SnapshotRow[]; notSeen: SnapshotRow[] }> {
  if (sourceTypes.length === 0) return { seen: [], notSeen: [] };
  const { rows } = await query<SnapshotRow>(
    `SELECT id, source_type, source_id, title, url, updated_at
     FROM items
     WHERE source_type = ANY($1::source_type[]) AND source_id IS NOT NULL`,
    [sourceTypes],
  );
  return partitionCarried(rows, cutoff);
}

/** Split rows into "carried forward by this run" and "left behind". Pure. */
export function partitionCarried(
  rows: SnapshotRow[],
  cutoff: Date,
): { seen: SnapshotRow[]; notSeen: SnapshotRow[] } {
  const seen: SnapshotRow[] = [];
  const notSeen: SnapshotRow[] = [];
  const at = cutoff.getTime();
  for (const r of rows) {
    (r.updated_at.getTime() >= at ? seen : notSeen).push(r);
  }
  return { seen, notSeen };
}

/**
 * Which left-behind rows count as removals. A source type that produced
 * NOTHING this run is "no data", not "everything removed" — a transient
 * upstream hiccup must not write thousands of removal events. Pure.
 */
export function removalsToRecord(notSeen: SnapshotRow[], seen: SnapshotRow[]): SnapshotRow[] {
  const seenTypes = new Set(seen.map(r => r.source_type));
  return notSeen.filter(r => seenTypes.has(r.source_type));
}

/** Which carried-forward rows are new (their source_id was not there before). Pure. */
export function additionsToRecord(seen: SnapshotRow[], beforeIds: Set<string>): SnapshotRow[] {
  return seen.filter(r => !beforeIds.has(`${r.source_type}|${r.source_id}`));
}

async function snapshotByType(): Promise<Map<string, Map<string, SnapshotRow>>> {
  const { rows } = await query<SnapshotRow>(
    `SELECT id, source_type, source_id, title, url, updated_at
     FROM items
     WHERE source_id IS NOT NULL`,
  );
  const out = new Map<string, Map<string, SnapshotRow>>();
  for (const r of rows) {
    let m = out.get(r.source_type);
    if (!m) {
      m = new Map();
      out.set(r.source_type, m);
    }
    m.set(r.source_id, r);
  }
  return out;
}

function toIdSet(
  snap: Map<string, Map<string, SnapshotRow>>,
  sourceTypes?: string[],
): { idSet: Map<string, Set<string>>; rows: Map<string, Map<string, SnapshotRow>> } {
  const types = sourceTypes && sourceTypes.length > 0
    ? new Set(sourceTypes)
    : new Set(snap.keys());
  const idSet = new Map<string, Set<string>>();
  const rows = new Map<string, Map<string, SnapshotRow>>();
  for (const t of types) {
    const m = snap.get(t) ?? new Map();
    rows.set(t, m);
    idSet.set(t, new Set(m.keys()));
  }
  return { idSet, rows };
}

// Wraps an importer. Snapshot is taken before, the importer is invoked, and
// the post-snapshot is taken after; the diff is reported per source_type.
// The wrapper is read-only on items — connectors still own the upsert.
//
// It also writes the ledger: an import_runs row, an item_events row per
// addition and removal, a last_seen_at stamp on everything that survived,
// and mined published_at / related_at dates. That bookkeeping is what makes
// a later date-filtered analysis and a bounded daily adjust possible.
// The ledger is best-effort — a failure there never fails the import.
export async function runWithDrift<T>(
  sourceTypes: string[] | undefined,
  doImport: () => Promise<T>,
  runSource?: string,
): Promise<{ result: T; drift: DriftResult }> {
  const types = sourceTypes && sourceTypes.length > 0 ? sourceTypes : [];
  const runId = await startRun(runSource ?? (types.join(',') || 'import'), types);

  // The BEFORE snapshot has to be taken before the import touches anything —
  // it is what the diff is measured against.
  const before = toIdSet(await snapshotByType(), sourceTypes);

  // The cutoff comes from the DATABASE clock, not the app clock: the
  // connectors stamp updated_at with the DB's NOW(), so the two have to be
  // compared against the same clock.
  const cutoff = (await query<{ now: Date }>('SELECT NOW() AS now')).rows[0]?.now ?? new Date();

  let result: T;
  try {
    result = await doImport();
  } catch (e) {
    await finishRun(runId, { added: 0, removed: 0, unchanged: 0 }, 'error', (e as Error).message);
    throw e;
  }

  const after = toIdSet(await snapshotByType(), sourceTypes);

  // ── What the import actually carried forward ─────────────────────────────
  // No connector deletes rows it no longer sees; they simply stop bumping
  // updated_at. So "the upstream dropped it" means "this row's updated_at is
  // older than the run". That is the only signal that distinguishes a
  // removal from an item that was simply not part of this import — and it is
  // the signal the per-source drift route already uses.
  const carried = await carriedRows(types, cutoff);
  const seenTypes = new Set(carried.seen.map(r => r.source_type));

  // A source type that produced NOTHING this run is treated as "no data",
  // not "everything removed". A transient upstream hiccup that yields an
  // empty list must not write thousands of removal events.
  const removedRows = removalsToRecord(carried.notSeen, carried.seen);

  const beforeIds = new Set<string>();
  for (const set of before.idSet.values()) for (const id of set) beforeIds.add(id);

  const addedRows = additionsToRecord(carried.seen, beforeIds);
  const unchangedCount = carried.seen.length - addedRows.length;

  const { added, removed, unchanged } = {
    added: addedRows.length,
    removed: removedRows.length,
    unchanged: unchangedCount,
  };

  const sampleAdded: DriftRecord[] = addedRows.slice(0, SAMPLE_LIMIT).map(r => ({
    id: r.id,
    title: r.title,
    url: r.url,
    source_type: r.source_type,
    source_id: r.source_id,
    updated_at: r.updated_at.toISOString(),
  }));
  const sampleRemoved: DriftRecord[] = removedRows.slice(0, SAMPLE_LIMIT).map(r => ({
    id: r.id,
    title: r.title,
    url: r.url,
    source_type: r.source_type,
    source_id: r.source_id,
    updated_at: r.updated_at.toISOString(),
  }));

  let totalBefore = 0;
  let totalAfter = 0;
  for (const set of before.idSet.values()) totalBefore += set.size;
  for (const set of after.idSet.values()) totalAfter += set.size;

  // ── The ledger ────────────────────────────────────────────────────────────
  // Every addition and removal becomes an event, so the corpus has a history
  // rather than just a current state. Capped so a first import of a huge
  // source can't blow up the log in one go.
  const MAX_EVENTS = 20_000;
  const events: EventRow[] = [];
  for (const r of addedRows) {
    if (events.length >= MAX_EVENTS) break;
    events.push({
      source_type: r.source_type,
      source_id: r.source_id,
      item_id: r.id,
      title: r.title,
      event: 'added',
      detail: { url: r.url },
    });
  }
  for (const r of removedRows) {
    if (events.length >= MAX_EVENTS) break;
    events.push({
      source_type: r.source_type,
      source_id: r.source_id,
      item_id: r.id,
      title: r.title,
      event: 'removed',
      detail: { url: r.url },
    });
  }
  await recordEvents(runId, events);

  // Everything the import carried forward was just observed. And anything
  // still missing a date gets one mined out of its metadata.
  await stampSeen(types, cutoff);
  await applyDates(types);

  const silent = types.filter(t => !seenTypes.has(t));
  await finishRun(
    runId,
    { added, removed, unchanged },
    'ok',
    undefined,
    silent.length > 0 ? `no rows returned for: ${silent.join(', ')} (removals not recorded for those)` : undefined,
  );

  return {
    result,
    drift: { totalBefore, totalAfter, added, removed, unchanged, sampleAdded, sampleRemoved },
  };
}
