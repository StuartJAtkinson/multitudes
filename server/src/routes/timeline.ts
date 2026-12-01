// routes/timeline.ts — the corpus as a time series.
//
// The whole point of ingesting as much as possible is being able to ask
// "when". This endpoint answers that in aggregate: how much of your
// footprint landed in each month/week/day, broken down by source, over any
// window.
//
//   GET /api/timeline?granularity=month&from=ISO&to=ISO&source=&kind=&top=3
//
// The date used is the same "effective" clock the items endpoint filters on:
// COALESCE(related_at, published_at, first_seen_at) — when you engaged with
// it, falling back to when the thing happened, falling back to when we first
// saw it. One clock everywhere, so a timeline and a filtered item list
// always agree.

import { Router } from 'express';
import { query } from '../db/index.js';

const router = Router();

const GRANULARITIES = ['day', 'week', 'month', 'quarter', 'year'] as const;
type Granularity = typeof GRANULARITIES[number];

interface BucketRow {
  bucket: Date;
  source_type: string;
  count: string | number;
}

interface TopRow {
  bucket: Date;
  title: string;
  url: string;
  source_type: string;
  kind: string | null;
}

router.get('/', async (req, res) => {
  try {
    const { granularity = 'month', from, to, source, kind, top = 0, limit = 500 } = req.query;

    const gran: Granularity = (GRANULARITIES as readonly string[]).includes(String(granularity))
      ? (granularity as Granularity)
      : 'month';

    // One filter set, two queries. The bucket expression's placeholder is
    // numbered after the filter placeholders, so the granularity parameter
    // is pushed last.
    const params: unknown[] = [];
    let where = 'COALESCE(related_at, published_at, first_seen_at) IS NOT NULL';

    if (typeof from === 'string' && from) {
      params.push(from);
      where += ` AND COALESCE(related_at, published_at, first_seen_at) >= $${params.length}`;
    }
    if (typeof to === 'string' && to) {
      params.push(to);
      where += ` AND COALESCE(related_at, published_at, first_seen_at) <= $${params.length}`;
    }
    if (typeof source === 'string' && source) {
      params.push(source);
      where += ` AND source_type = $${params.length}`;
    }
    if (typeof kind === 'string' && kind) {
      params.push(kind);
      where += ` AND kind = $${params.length}`;
    }

    params.push(gran);
    const bucketExpr = `date_trunc($${params.length}::text, COALESCE(related_at, published_at, first_seen_at))`;

    const { rows } = await query<BucketRow>(
      `SELECT ${bucketExpr} AS bucket, source_type, COUNT(*) AS count
       FROM items
       WHERE ${where}
       GROUP BY 1, 2
       ORDER BY 1`,
      params,
    );

    const buckets = new Map<string, { bucket: string; total: number; bySource: Record<string, number> }>();
    for (const r of rows) {
      const key = r.bucket.toISOString();
      let b = buckets.get(key);
      if (!b) {
        b = { bucket: key, total: 0, bySource: {} };
        buckets.set(key, b);
      }
      const n = Number(r.count);
      b.total += n;
      b.bySource[r.source_type] = (b.bySource[r.source_type] ?? 0) + n;
    }

    const all = [...buckets.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
    const limited = all.slice(-Math.max(1, Math.min(Number(limit) || 500, 5000)));

    // Optional: the top items in each bucket, so the timeline is browsable
    // rather than just a bar chart.
    let topItems: Array<{ bucket: string; title: string; url: string; source_type: string; kind: string | null }> = [];
    const topN = Math.min(Number(top) || 0, 10);
    if (topN > 0) {
      const topParams = [...params, topN];
      const { rows: topRows } = await query<TopRow>(
        `SELECT DISTINCT ON (${bucketExpr})
                ${bucketExpr} AS bucket,
                title, url, source_type, kind
         FROM items
         WHERE ${where}
         ORDER BY 1, 3`,
        topParams,
      );
      topItems = topRows.map(r => ({
        bucket: r.bucket.toISOString(),
        title: r.title,
        url: r.url,
        source_type: r.source_type,
        kind: r.kind,
      }));
    }

    const total = limited.reduce((sum, b) => sum + b.total, 0);
    res.json({
      granularity: gran,
      clock: 'COALESCE(related_at, published_at, first_seen_at)',
      from: typeof from === 'string' ? from : null,
      to: typeof to === 'string' ? to : null,
      total,
      buckets: limited,
      top: topItems,
    });
  } catch (e) {
    console.error('[timeline]:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

export default router;
