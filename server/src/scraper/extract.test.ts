// extract.test.ts — runnable self-check for the DOM-tree grouping heuristic.
// Run with: `tsx server/src/scraper/extract.test.ts`.
import assert from 'node:assert/strict';
import { groupIntoObservations, type RawAnchor } from './extract.js';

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

console.log(`${passed} passed`);
