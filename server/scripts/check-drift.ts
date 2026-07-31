// scripts/check-drift.ts — runnable check for the pure drift diff in
// server/src/ai/drift.ts. No DB required.
//
// Run with: npx tsx server/scripts/check-drift.ts
// Pass when all assertions hold; exit 1 otherwise. This is the only
// verification for the diff logic — the snapshot query is covered by the
// rest of the import integration tests.

import { computeDrift } from '../src/ai/drift.js';

function set(...ids: string[]): Set<string> {
  return new Set(ids);
}

function expect(label: string, got: unknown, want: unknown): void {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? 'OK' : 'FAIL'}  ${label}  got=${JSON.stringify(got)} want=${JSON.stringify(want)}`);
  if (!ok) process.exitCode = 1;
}

const before = new Map<string, Set<string>>([
  ['github_star', set('1', '2', '3', '4')],
  ['bluesky_follow', set('a', 'b', 'c')],
]);
const after = new Map<string, Set<string>>([
  ['github_star', set('2', '3', '5')],   // added 5, removed 1, 4
  ['bluesky_follow', set('a', 'b', 'c')], // no drift
  ['mastodon_follow', set('x')],          // brand-new source_type
]);

const d = computeDrift(before, after);
expect('pure diff: added', d.added, 2);    // github:5, mastodon:x
expect('pure diff: removed', d.removed, 2); // github:1, 4
expect('pure diff: unchanged', d.unchanged, 5); // github:2,3 + bsky:a,b,c

// Empty before/after → all zeros (no false drift on a fresh DB).
const empty = computeDrift(new Map(), new Map());
expect('empty diff: added', empty.added, 0);
expect('empty diff: removed', empty.removed, 0);
expect('empty diff: unchanged', empty.unchanged, 0);

// Symmetric: a full replace should mark every before row as removed and
// every after row as added, with no unchanged.
const beforeFull = new Map<string, Set<string>>([['chrome_bookmark', set('u1', 'u2')]]);
const afterFull = new Map<string, Set<string>>([['chrome_bookmark', set('u3', 'u4')]]);
const full = computeDrift(beforeFull, afterFull);
expect('full replace: added', full.added, 2);
expect('full replace: removed', full.removed, 2);
expect('full replace: unchanged', full.unchanged, 0);

if (process.exitCode) {
  console.error('\ncheck-drift: FAILED');
} else {
  console.log('\ncheck-drift: passed');
}
