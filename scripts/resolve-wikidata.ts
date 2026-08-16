// ponytail: opt-in script. Iterates entities, looks each one up on
// Wikidata via the external-id matcher (with name fallback), writes
// the QID + provenance JSON back. Skips entities already resolved;
// pass `--refresh` to re-resolve them all.

import { fileURLToPath } from 'url';
import path from 'path';
import dotenv from 'dotenv';
import pg from 'pg';

import { resolveEntity, type ExternalItem } from '../server/src/ai/wikidata.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

const REFRESH = process.argv.includes('--refresh');
const FACET_FILTER = (() => {
  const i = process.argv.indexOf('--facet');
  return i >= 0 ? process.argv[i + 1] : null;
})();
const ENTITY_FILTER = (() => {
  const i = process.argv.indexOf('--entity');
  return i >= 0 ? process.argv[i + 1] : null;
})();

interface EntityRow {
  id: string;
  name: string;
  wikidata_qid: string | null;
  items: { source: string; url: string | null }[];
}

async function loadEntities(): Promise<EntityRow[]> {
  const params: unknown[] = [];
  const where: string[] = [];
  if (ENTITY_FILTER) { params.push(ENTITY_FILTER); where.push(`e.id = $${params.length}::uuid`); }
  if (FACET_FILTER) {
    params.push(FACET_FILTER);
    where.push(`e.facet_id = $${params.length}::uuid`);
  }
  if (!REFRESH) where.push(`e.wikidata_qid IS NULL`);

  const sql = `
    SELECT e.id, e.name, e.wikidata_qid,
           COALESCE(
             (SELECT json_agg(json_build_object('source', i.source_type, 'url', i.url))
              FROM items i WHERE i.entity_id = e.id),
             '[]'::json
           ) AS items
    FROM entities e
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY e.item_count DESC NULLS LAST, e.name
  `;
  const { rows } = await pool.query<EntityRow>(sql, params);
  return rows;
}

async function writeBack(entityId: string, qid: string | null, props: unknown): Promise<void> {
  await pool.query(
    `UPDATE entities
        SET wikidata_qid = $2,
            wikidata_props = $3,
            resolved_at = NOW()
      WHERE id = $1::uuid`,
    [entityId, qid, props ? JSON.stringify(props) : null],
  );
}

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL not set; cannot proceed.');
    process.exit(1);
  }
  const args = process.argv.slice(2);
  console.log(`resolve-wikidata ${args.length ? args.join(' ') : '(default: unresolved entities only)'}`);

  const entities = await loadEntities();
  console.log(`Loaded ${entities.length} entities to resolve`);

  let resolved = 0;
  let lowConfidence = 0;
  let noMatch = 0;
  let errors = 0;

  for (const e of entities) {
    const items: ExternalItem[] = (typeof e.items === 'string'
      ? JSON.parse(e.items)
      : e.items
    ).filter((i: ExternalItem) => i.url);

    try {
      const match = await resolveEntity(items, e.name);
      if (!match) {
        // Mark attempted-but-not-found with empty qid so we don't retry.
        await writeBack(e.id, '', { strategy: 'none', tried_at: new Date().toISOString() });
        noMatch++;
        continue;
      }

      const isLowConfidence = !match.props.property;
      if (isLowConfidence) lowConfidence++; else resolved++;

      await writeBack(e.id, match.qid, match.props);
      console.log(`  ${e.name.padEnd(28)} → ${match.qid}${isLowConfidence ? '  (name-only)' : ''}`);
    } catch (err) {
      errors++;
      console.error(`  ${e.name}: ${err instanceof Error ? err.message : String(err)}`);
    }

    // Polite throttle: ~10 req/s keeps us well under Wikidata's 50/s limit
    // and leaves headroom for the UI's concurrent calls.
    await new Promise((r) => setTimeout(r, 100));
  }

  console.log(`\nDone. resolved=${resolved} low-confidence=${lowConfidence} no-match=${noMatch} errors=${errors}`);
  await pool.end();
}

main().catch(async (err) => {
  console.error('Fatal:', err);
  await pool.end();
  process.exit(1);
});
