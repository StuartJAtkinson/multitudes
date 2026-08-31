// extract.test.ts — runnable self-check for the DOM-tree grouping heuristic.
// Run with: `tsx server/src/scraper/extract.test.ts`.
import assert from 'node:assert/strict';
import { groupIntoObservations, buildObservationsInsert, type RawAnchor, type RawObservation } from './extract.js';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n    ${(e as Error).message}`); process.exitCode = 1; }
}

function anchor(over: Partial<RawAnchor>): RawAnchor {
  return { href: 'https://x.test/a', text: 'Item', parentTag: 'LI', grandparentTag: 'UL', className: 'card', ...over };
}

test('groups >=3 anchors sharing a DOM shape into observations', () => {
  const anchors = [
    anchor({ href: 'https://x.test/1', text: 'One' }),
    anchor({ href: 'https://x.test/2', text: 'Two' }),
    anchor({ href: 'https://x.test/3', text: 'Three' }),
  ];
  const out = groupIntoObservations(anchors);
  assert.equal(out.length, 3);
  assert.equal(out[0].kind, 'follow');
  assert.equal(out[0].target_url, 'https://x.test/1');
  assert.equal(out[0].target_name, 'One');
});

test('drops shapes with fewer than 3 anchors (not a list)', () => {
  const anchors = [
    anchor({ href: 'https://x.test/1', text: 'One' }),
    anchor({ href: 'https://x.test/2', text: 'Two' }),
  ];
  assert.equal(groupIntoObservations(anchors).length, 0);
});

test('drops anchors with near-empty text', () => {
  const anchors = [
    anchor({ href: 'https://x.test/1', text: 'One' }),
    anchor({ href: 'https://x.test/2', text: 'Two' }),
    anchor({ href: 'https://x.test/3', text: '' }),
  ];
  const out = groupIntoObservations(anchors);
  assert.equal(out.length, 2);
});

test('dedups by (href, text)', () => {
  const anchors = [
    anchor({ href: 'https://x.test/1', text: 'One' }),
    anchor({ href: 'https://x.test/1', text: 'One' }),
    anchor({ href: 'https://x.test/2', text: 'Two' }),
    anchor({ href: 'https://x.test/3', text: 'Three' }),
  ];
  const out = groupIntoObservations(anchors);
  assert.equal(out.length, 3);
});

test('different DOM shapes are grouped independently', () => {
  const anchors = [
    anchor({ href: 'https://x.test/1', text: 'One', className: 'card' }),
    anchor({ href: 'https://x.test/2', text: 'Two', className: 'card' }),
    anchor({ href: 'https://x.test/3', text: 'Three', className: 'card' }),
    anchor({ href: 'https://x.test/nav', text: 'Nav', className: 'navlink' }),
  ];
  const out = groupIntoObservations(anchors);
  assert.equal(out.length, 3);
  assert.ok(!out.some((o) => o.target_url === 'https://x.test/nav'));
});

function observation(over: Partial<RawObservation>): RawObservation {
  return { kind: 'follow', label: 'Followed: X', target_url: 'https://x.test', target_name: 'X', weight: 1.0, raw: {}, ...over };
}

test('buildObservationsInsert keeps $N placeholders in lockstep with flattened values', () => {
  const observations = [
    observation({ label: 'Followed: One', target_name: 'One' }),
    observation({ kind: 'like', label: 'Liked: Two', target_name: 'Two' }),
  ];
  const { sql, values } = buildObservationsInsert('page-1', 'site-1', observations);
  assert.equal(values.length, 16);                    // 8 columns x 2 rows
  assert.ok(sql.includes('($1,$2,$3,$4,$5,$6,$7,$8)'));
  assert.ok(sql.includes('($9,$10,$11,$12,$13,$14,$15,$16)'));
  assert.equal(values[0], 'page-1');
  assert.equal(values[1], 'site-1');
  assert.equal(values[2], 'follow');
  assert.equal(values[8], 'page-1');                   // second row starts fresh with pageId/siteId
  assert.equal(values[10], 'like');
  assert.equal(values[7], JSON.stringify({}));          // raw is JSON-stringified
});

test('buildObservationsInsert on zero rows produces no placeholders', () => {
  const { sql, values } = buildObservationsInsert('page-1', 'site-1', []);
  assert.equal(values.length, 0);
  assert.ok(sql.includes('VALUES'));
});

console.log(`${passed} passed`);
