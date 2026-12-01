// scripts/seed-ontology.ts — install the BFO / ToK / Wikidata schema into
// the database.
//
//   npm run db:seed:ontology
//
// Idempotent: every table is upserted by key, so re-running after an edit to
// server/src/db/ontology.ts updates the taxonomy in place.

import dotenv from 'dotenv';
import path from 'path';
import { seedOntology } from '../server/src/db/ontology.js';
import { query } from '../server/src/db/index.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

async function main() {
  console.log('Seeding the ontology…');
  const counts = await seedOntology();
  for (const [k, v] of Object.entries(counts)) {
    console.log(`  ${k.padEnd(10)} ${v}`);
  }

  const { rows } = await query(
    `SELECT p.label AS plane, c.label AS cell
     FROM tok_cells c JOIN tok_planes p ON p.key = c.plane_key
     ORDER BY p.ordinal, c.level_key`,
  );
  console.log('\nLattice:');
  for (const r of rows) console.log(`  ${String(r.plane).padEnd(20)} ${r.cell}`);

  const { rows: missing } = await query(
    `SELECT source_type FROM source_dimensions WHERE tok_cell_key IS NULL
     UNION
     SELECT source_type FROM (
       SELECT DISTINCT i.source_type FROM items i
       LEFT JOIN source_dimensions d ON d.source_type = i.source_type
       WHERE d.source_type IS NULL
     ) x`,
  );
  if (missing.length > 0) {
    console.log(`\nUnmapped source types (add them to SOURCE_DIMENSIONS):`);
    for (const m of missing) console.log(`  ${m.source_type}`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
