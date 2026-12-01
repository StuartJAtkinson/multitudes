// scripts/backfill-dates.ts — mine published_at / related_at for the rows
// that were imported before the temporal layer existed.
//
// The connectors already stored the upstream dates; they just stored them
// under different names (created_at, indexedAt, timeAdded, date_added, …).
// This walks the corpus once and fills the two new columns from what is
// already in metadata.
//
//   npm run db:backfill:dates

import dotenv from 'dotenv';
import path from 'path';
import { query } from '../server/src/db/index.js';
import { applyDates } from '../server/src/db/runs.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const BATCH = 5000;

async function main() {
  const { rows } = await query<{ source_type: string }>(
    `SELECT DISTINCT source_type FROM items ORDER BY source_type`,
  );

  let grand = 0;
  for (const r of rows) {
    let total = 0;
    for (;;) {
      // applyDates only selects rows where BOTH columns are still null, so
      // this loop terminates even when only one date could be derived.
      const n = await applyDates([r.source_type], BATCH);
      total += n;
      if (n < BATCH) break;
    }
    grand += total;
    console.log(`  ${r.source_type.padEnd(28)} ${total}`);
  }

  console.log(`\nBackfilled dates on ${grand} items.`);

  const { rows: dated } = await query<{ dated: string; total: string }>(
    `SELECT COUNT(*) FILTER (WHERE published_at IS NOT NULL OR related_at IS NOT NULL) AS dated,
            COUNT(*) AS total
     FROM items`,
  );
  const datedN = Number(dated[0]?.dated ?? 0);
  const totalN = Number(dated[0]?.total ?? 0);
  console.log(`Items with a usable date: ${datedN}/${totalN}`);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
