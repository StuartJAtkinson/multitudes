// routes/drift.ts — read-only list of items that vanished from an upstream
// since the last import of a given source_type. The per-import response in
// routes/import.ts only ships a bounded sample; this endpoint returns the
// full list when the user clicks through the toast.
//
//   GET /api/drift/recent                — last import per source_type, with
//                                            drift summary for the banner.
//   GET /api/drift/:source_type?since=ISO  — items whose upstream source_id
//                                            no longer appears in the most
//                                            recent import, and whose
//                                            `updated_at` is older than the
//                                            last import.
//
// Two more read-only views over the same ledger (added 2026-10-10):
//
//   GET /api/drift/runs?limit=N       — recent import_runs rows: what ran,
//                                      when, over which sources, and how
//                                      much moved.
//   GET /api/drift/events?since=ISO   — the append-only item_events log.
//                                      This is the input to a bounded daily
//                                      re-cluster: only what changed needs
//                                      re-examining.

import { Router } from 'express';
import { query } from '../db/index.js';

const router = Router();

interface SourceSummary {
  source_type: string;
  last_import: string | null;
  total: number;
  before_last: number;
  removed: number;
}

router.get('/recent', async (_req, res) => {
  try {
    // One row per source_type: the cutoff is the latest updated_at for that
    // type, the `total` is the current row count, the `before_last` is the
    // count strictly before the latest batch (i.e. the rows that *would*
    // have drifted if the user never re-imported), and `removed` is the
    // most recent re-import's removed count inferred from the gap.
    //
    // ponytail: window functions inside FILTER are disallowed on PG 16+, so
    // compute the per-source max once in a CTE and join it back. Same plan,
    // PG-acceptable shape.
    const { rows } = await query<{
      source_type: string;
      last_import: Date | null;
      total: string | number;
      before_last: string | number;
    }>(
      `WITH max_per_source AS (
         SELECT source_type, MAX(updated_at) AS max_updated
         FROM items
         GROUP BY source_type
       )
       SELECT
         i.source_type,
         MAX(i.updated_at)                                  AS last_import,
         COUNT(*)                                            AS total,
         COUNT(*) FILTER (WHERE i.updated_at < m.max_updated) AS before_last
       FROM items i
       JOIN max_per_source m USING (source_type)
       GROUP BY i.source_type, m.max_updated
       ORDER BY i.source_type`,
    );

    const out: SourceSummary[] = rows.map((r) => {
      const total = Number(r.total);
      const beforeLast = Number(r.before_last);
      // Approximation: if total == beforeLast the import was a no-op drift-wise
      // (or the data was always there). If total < beforeLast some upstream rows
      // were dropped. Cap negative `removed` to 0 in case of partial deletes.
      const removed = Math.max(0, beforeLast - (total - beforeLast));
      return {
        source_type: r.source_type,
        last_import: r.last_import ? r.last_import.toISOString() : null,
        total,
        before_last: beforeLast,
        removed,
      };
    });

    res.json({ sources: out });
  } catch (e) {
    console.error('[drift/recent]:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

// The import ledger — one row per import.
router.get('/runs', async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 50, 500));
    const { rows } = await query(
      `SELECT id, source, source_types, started_at, finished_at, status,
              added, removed, unchanged, error, note
       FROM import_runs
       ORDER BY started_at DESC
       LIMIT $1`,
      [limit],
    );
    res.json({ runs: rows });
  } catch (e) {
    console.error('[drift/runs]:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

// The change log — append-only, one row per addition or removal.
router.get('/events', async (req, res) => {
  try {
    const { since, event, source } = req.query;
    const limit = Math.max(1, Math.min(Number(req.query.limit) || 200, 2000));

    const params: unknown[] = [];
    let where = '1=1';
    if (typeof since === 'string' && since) {
      params.push(since);
      where += ` AND occurred_at >= $${params.length}`;
    }
    if (typeof event === 'string' && event) {
      params.push(event);
      where += ` AND event = $${params.length}`;
    }
    if (typeof source === 'string' && source) {
      params.push(source);
      where += ` AND source_type = $${params.length}`;
    }
    params.push(limit);

    const { rows } = await query(
      `SELECT id, run_id, source_type, source_id, item_id, title, event, occurred_at, detail
       FROM item_events
       WHERE ${where}
       ORDER BY occurred_at DESC
       LIMIT $${params.length}`,
      params,
    );
    res.json({ events: rows });
  } catch (e) {
    console.error('[drift/events]:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

interface DriftRow {
  id: string;
  title: string;
  url: string;
  source_type: string;
  source_id: string;
  updated_at: Date;
}

router.get('/:source_type', async (req, res) => {
  const sourceType = req.params.source_type;
  const sinceParam = typeof req.query.since === 'string' ? req.query.since : null;

  try {
    // Last import time for this source_type. Items updated before that AND
    // not re-upserted by the most recent import are the drift set. We use
    // the global MAX(updated_at) per source_type as the "last import" proxy
    // — same signal lastImportBySource() already returns in oauthStore.
    const cutoff = sinceParam ?? (
      await query<{ last: Date | null }>(
        `SELECT MAX(updated_at) AS last FROM items WHERE source_type = $1`,
        [sourceType],
      )
    ).rows[0]?.last?.toISOString() ?? null;

    if (!cutoff) {
      // Never imported — nothing to drift from.
      return res.json({ source_type: sourceType, cutoff: null, removed: [] });
    }

    // Drift = items that exist for this source_type, were last touched
    // before the cutoff, and whose source_id wasn't carried forward in the
    // most recent import. We treat that as: updated_at strictly less than
    // the cutoff. Connectors all upsert on (source_type, source_id), so a
    // row that's still on the old `updated_at` is one the upstream no
    // longer returned.
    const { rows } = await query<DriftRow>(
      `SELECT id, title, url, source_type, source_id, updated_at
       FROM items
       WHERE source_type = $1
         AND source_id IS NOT NULL
         AND updated_at < $2
       ORDER BY updated_at DESC
       LIMIT 500`,
      [sourceType, cutoff],
    );

    res.json({
      source_type: sourceType,
      cutoff,
      removed: rows.map((r) => ({ ...r, updated_at: r.updated_at.toISOString() })),
    });
  } catch (e) {
    console.error(`[drift] ${sourceType}:`, e);
    res.status(500).json({ error: (e as Error).message });
  }
});

export default router;
