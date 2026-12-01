// dates.test.ts — runnable self-check for the metadata date miner.
// Run with: `tsx server/src/db/dates.test.ts`. No DB.
import assert from 'node:assert/strict';
import { deriveDates, effectiveDate } from './dates.js';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n    ${(e as Error).message}`); process.exitCode = 1; }
}

test('deriveDates: a creation date is published_at, not related_at', () => {
  const d = deriveDates({ created_at: '2026-03-04T10:00:00Z' });
  assert.equal(d.publishedAt?.toISOString(), '2026-03-04T10:00:00.000Z');
  assert.equal(d.relatedAt, undefined);
});

test('deriveDates: an engagement date is related_at', () => {
  const d = deriveDates({ starred_at: '2026-01-02T03:04:05Z' });
  assert.equal(d.relatedAt?.toISOString(), '2026-01-02T03:04:05.000Z');
  assert.equal(d.publishedAt, undefined);
});

test('deriveDates: each connector dialect maps to the right column', () => {
  // GitHub
  const gh = deriveDates({ created_at: '2020-05-05T00:00:00Z', starred_at: '2026-06-06T00:00:00Z' });
  assert.equal(gh.publishedAt?.toISOString(), '2020-05-05T00:00:00.000Z');
  assert.equal(gh.relatedAt?.toISOString(), '2026-06-06T00:00:00.000Z');

  // Bluesky
  const bs = deriveDates({ indexedAt: '2026-02-02T00:00:00Z' });
  assert.equal(bs.relatedAt?.toISOString(), '2026-02-02T00:00:00.000Z');

  // Pocket
  const pk = deriveDates({ timeAdded: '2026-04-04T00:00:00Z' });
  assert.equal(pk.relatedAt?.toISOString(), '2026-04-04T00:00:00.000Z');

  // Chrome bookmarks
  const cb = deriveDates({ date_added: '2026-07-07T00:00:00Z' });
  assert.equal(cb.relatedAt?.toISOString(), '2026-07-07T00:00:00.000Z');

  // Meta Horizon
  const mh = deriveDates({ savedAt: '2026-08-08T00:00:00Z', visitedAt: '2026-08-09T00:00:00Z' });
  assert.equal(mh.relatedAt?.toISOString(), '2026-08-08T00:00:00.000Z');
});

test('deriveDates: a key in both lists is treated as engagement', () => {
  const d = deriveDates({ publishedAt: '2026-09-09T00:00:00Z' });
  assert.equal(d.relatedAt?.toISOString(), '2026-09-09T00:00:00.000Z');
  assert.equal(d.publishedAt, undefined);
});

test('deriveDates: unix seconds and milliseconds both parse', () => {
  const s = deriveDates({ added_time: 1_700_000_000 });
  assert.equal(s.relatedAt?.toISOString(), new Date(1_700_000_000_000).toISOString());
  const ms = deriveDates({ added_time: 1_700_000_000_000 });
  assert.equal(ms.relatedAt?.toISOString(), new Date(1_700_000_000_000).toISOString());
});

test('deriveDates: junk in, nothing out', () => {
  assert.deepEqual(deriveDates(null), {});
  assert.deepEqual(deriveDates('nope'), {});
  assert.deepEqual(deriveDates([]), {});
  assert.deepEqual(deriveDates({ created_at: 'not a date' }), {});
});

test('deriveDates: an unknown date-shaped key is still found', () => {
  const d = deriveDates({ someVendorField: '2025-12-25T00:00:00Z' });
  assert.equal(d.relatedAt?.toISOString(), '2025-12-25T00:00:00.000Z');
});

test('effectiveDate: engagement wins, then publication, then first seen', () => {
  const r = new Date('2026-01-01');
  const p = new Date('2020-01-01');
  const f = new Date('2019-01-01');
  assert.equal(effectiveDate(r, p, f)?.toISOString(), r.toISOString());
  assert.equal(effectiveDate(null, p, f)?.toISOString(), p.toISOString());
  assert.equal(effectiveDate(null, null, f)?.toISOString(), f.toISOString());
  assert.equal(effectiveDate(null, null, null), null);
});

console.log(`\n${passed} passed`);
