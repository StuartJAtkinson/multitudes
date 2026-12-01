// drift.test.ts — runnable self-check for the drift/ledger semantics.
// Run with: `tsx server/src/ai/drift.test.ts`. No DB.
import assert from 'node:assert/strict';
import {
  computeDrift,
  partitionCarried,
  removalsToRecord,
  additionsToRecord,
} from './drift.js';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n    ${(e as Error).message}`); process.exitCode = 1; }
}

const row = (source_type: string, source_id: string, updated_at: string) => ({
  id: `id-${source_type}-${source_id}`,
  source_type,
  source_id,
  title: `${source_type}:${source_id}`,
  url: `https://example.test/${source_id}`,
  updated_at: new Date(updated_at),
});

const CUTOFF = new Date('2026-10-10T12:00:00Z');

test('computeDrift: unchanged when the two sets match', () => {
  const m = new Map([['github_star', new Set(['a', 'b'])]]);
  const r = computeDrift(m, m);
  assert.deepEqual(r, { added: 0, removed: 0, unchanged: 2 });
});

test('partitionCarried: rows bumped by the run are seen, older rows are left behind', () => {
  const rows = [
    row('github_star', 'a', '2026-10-10T12:00:01Z'),   // upserted during the run
    row('github_star', 'b', '2026-10-10T11:59:59Z'),   // not touched
  ];
  const { seen, notSeen } = partitionCarried(rows, CUTOFF);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].source_id, 'a');
  assert.equal(notSeen.length, 1);
  assert.equal(notSeen[0].source_id, 'b');
});

test('removalsToRecord: a left-behind row counts as removed', () => {
  const seen = [row('github_star', 'a', '2026-10-10T12:00:01Z')];
  const notSeen = [row('github_star', 'gone', '2026-01-01T00:00:00Z')];
  assert.equal(removalsToRecord(notSeen, seen).length, 1);
});

test('removalsToRecord: a source type that returned nothing records NO removals', () => {
  // The upstream hiccupped and returned an empty list. Every row of that
  // source looks left behind — but nothing was removed.
  const seen = [row('github_star', 'a', '2026-10-10T12:00:01Z')];
  const notSeen = [
    row('bluesky_follow', 'b1', '2026-01-01T00:00:00Z'),
    row('bluesky_follow', 'b2', '2026-01-02T00:00:00Z'),
  ];
  assert.equal(removalsToRecord(notSeen, seen).length, 0);
});

test('removalsToRecord: one silent source does not silence the others', () => {
  const seen = [row('github_star', 'a', '2026-10-10T12:00:01Z')];
  const notSeen = [
    row('github_star', 'gone', '2026-01-01T00:00:00Z'),
    row('bluesky_follow', 'b1', '2026-01-01T00:00:00Z'),
  ];
  const removed = removalsToRecord(notSeen, seen);
  assert.equal(removed.length, 1);
  assert.equal(removed[0].source_type, 'github_star');
});

test('additionsToRecord: a carried row that was there before is not an addition', () => {
  const seen = [
    row('github_star', 'a', '2026-10-10T12:00:01Z'),
    row('github_star', 'new', '2026-10-10T12:00:01Z'),
  ];
  const before = new Set(['github_star|a']);
  const added = additionsToRecord(seen, before);
  assert.equal(added.length, 1);
  assert.equal(added[0].source_id, 'new');
});

console.log(`\n${passed} passed`);
