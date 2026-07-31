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
export async function runWithDrift<T>(
  sourceTypes: string[] | undefined,
  doImport: () => Promise<T>,
): Promise<{ result: T; drift: DriftResult }> {
  const before = toIdSet(await snapshotByType(), sourceTypes);
  const result = await doImport();
  const after = toIdSet(await snapshotByType(), sourceTypes);

  const { added, removed, unchanged } = computeDrift(before.idSet, after.idSet);

  const sampleAdded: DriftRecord[] = [];
  const sampleRemoved: DriftRecord[] = [];
  const seenTypes = new Set<string>([...after.idSet.keys(), ...before.idSet.keys()]);
  for (const t of seenTypes) {
    if (sampleAdded.length >= SAMPLE_LIMIT && sampleRemoved.length >= SAMPLE_LIMIT) break;
    const aRows = after.rows.get(t) ?? new Map();
    const bRows = before.rows.get(t) ?? new Map();
    for (const [id, row] of aRows) {
      if (sampleAdded.length >= SAMPLE_LIMIT) break;
      if (!bRows.has(id)) {
        sampleAdded.push({ ...row, source_type: t, source_id: id, updated_at: row.updated_at.toISOString() });
      }
    }
    for (const [id, row] of bRows) {
      if (sampleRemoved.length >= SAMPLE_LIMIT) break;
      if (!aRows.has(id)) {
        sampleRemoved.push({ ...row, source_type: t, source_id: id, updated_at: row.updated_at.toISOString() });
      }
    }
  }

  let totalBefore = 0;
  let totalAfter = 0;
  for (const set of before.idSet.values()) totalBefore += set.size;
  for (const set of after.idSet.values()) totalAfter += set.size;

  return {
    result,
    drift: { totalBefore, totalAfter, added, removed, unchanged, sampleAdded, sampleRemoved },
  };
}
