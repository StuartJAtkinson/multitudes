// db/migrate.test.ts — runnable self-check for the migration ordering.
//
//   npx tsx server/src/db/migrate.test.ts
//
// No DB: migrationOrder is a pure function over the file list.

import assert from 'node:assert/strict';
import { migrationOrder } from './migrate.js';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n    ${(e as Error).message}`); process.exitCode = 1; }
}

const REAL = [
  '002_shared_core.sql',
  '003_oauth_and_kind.sql',
  '004_wikidata.sql',
  '005_scraper.sql',
  '006_unassigned_view_wikidata.sql',
  '007_identity_observations.sql',
  '008_meta_horizon.sql',
  '009_temporal.sql',
  '010_ontology.sql',
  '011_source_types.sql',
  'schema.sql',
];

test('migrationOrder: schema.sql runs first', () => {
  // Every numbered migration alters a table schema.sql creates. With
  // schema.sql last, 002's "REFERENCES entities" fails on a fresh database.
  assert.equal(migrationOrder(REAL)[0], 'schema.sql');
});

test('migrationOrder: the numbered migrations run in numeric order', () => {
  const numbered = migrationOrder(REAL).slice(1);
  assert.deepEqual(numbered, REAL.filter((f) => f !== 'schema.sql'));
});

test('migrationOrder: the whole list is applied exactly once', () => {
  const ordered = migrationOrder(REAL);
  assert.equal(ordered.length, REAL.length);
  assert.deepEqual([...ordered].sort(), [...REAL].sort());
});

test('migrationOrder: it is stable whatever order the filesystem reports', () => {
  const shuffled = [...REAL].reverse();
  assert.deepEqual(migrationOrder(shuffled), migrationOrder(REAL));
});

test('migrationOrder: a directory without schema.sql still sorts numerically', () => {
  const out = migrationOrder(['009_temporal.sql', '002_shared_core.sql']);
  assert.deepEqual(out, ['002_shared_core.sql', '009_temporal.sql']);
});

console.log(`\n${passed} passed`);
