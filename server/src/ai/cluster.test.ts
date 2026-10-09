// cluster.test.ts — runnable self-check for the heuristic clusterers.
// Run with: `tsx server/src/ai/cluster.test.ts`. No DB, no LLM.
import assert from 'node:assert/strict';
import { heuristicCluster, heuristicPreMerge, isPrefixCollision, clusterByCosine, type Entity } from './cluster.js';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n    ${(e as Error).message}`); process.exitCode = 1; }
}

const ent = (id: string, name: string, kind: string, over: Partial<Entity> = {}): Entity => ({ id, name, kind, ...over });
const ids = (groups: Entity[][]) => groups.map(g => g.map(e => e.id).sort()).sort();

test('isPrefixCollision: token and contiguous prefixes collide', () => {
  assert.equal(isPrefixCollision('Jellyfin', 'Jellyfin Rewind'), true);
  assert.equal(isPrefixCollision('anthropics', 'anthropics-daily'), true);
});

test('isPrefixCollision: equal, empty, and non-leading names do not', () => {
  assert.equal(isPrefixCollision('Foo', ' foo '), false);
  assert.equal(isPrefixCollision('', 'foo'), false);
  assert.equal(isPrefixCollision('Hub', 'GitHub'), false);
});

test('heuristicCluster: groups by host, attaches hostless entity by name token', () => {
  const groups = heuristicCluster([
    ent('a', 'Rust Lang', 'person', { primaryHost: 'rust-lang.org' }),
    ent('b', 'Rust Blog', 'media', { primaryHost: 'rust-lang.org' }),
    ent('c', 'Rust Weekly', 'media'),
  ]);
  assert.deepEqual(ids(groups), [['a', 'b', 'c']]);
});

test('heuristicCluster: drops lone entities under 3 items, keeps busier ones', () => {
  const groups = heuristicCluster([
    ent('x', 'Quiet', 'person', { itemCount: 1 }),
    ent('y', 'Busy', 'person', { itemCount: 5 }),
  ]);
  assert.deepEqual(ids(groups), [['y']]);
});

test('heuristicPreMerge: same host + name across kinds merges', () => {
  const groups = heuristicPreMerge([
    ent('1', 'Anthropic', 'business', { primaryHost: 'www.anthropic.com' }),
    ent('2', 'anthropic', 'media', { primaryHost: 'anthropic.com' }),
  ]);
  assert.deepEqual(ids(groups), [['1', '2']]);
});

test('heuristicPreMerge: same-kind duplicates are not cross-source merges', () => {
  assert.deepEqual(heuristicPreMerge([ent('1', 'Rust', 'media'), ent('2', 'Rust', 'media')]), []);
});

test('heuristicPreMerge: prefix collision is not merged by token overlap', () => {
  assert.deepEqual(heuristicPreMerge([ent('1', 'Jellyfin', 'product'), ent('2', 'Jellyfin Rewind', 'media')]), []);
});

test('clusterByCosine: unions cross-kind pairs above threshold only', () => {
  const es = [ent('a', 'A', 'person'), ent('b', 'B', 'media'), ent('c', 'C', 'person')];
  const vs = [[1, 0], [0.99, 0.1], [0, 1]];
  assert.deepEqual(ids(clusterByCosine(es, vs, 0.9)), [['a', 'b']]);
});

test('clusterByCosine: same-kind similar vectors stay apart', () => {
  assert.deepEqual(clusterByCosine([ent('a', 'A', 'person'), ent('b', 'B', 'person')], [[1, 0], [1, 0]], 0.5), []);
});

test('clusterByCosine: length mismatch throws', () => {
  assert.throws(() => clusterByCosine([ent('a', 'A', 'person')], [], 0.5));
});

console.log(`\n${passed} passed`);
