// ponytail: one-shot self-check for cosine threshold union-find clustering.
// Run with: npx tsx scripts/check-embeddings-cluster.ts
import {
  clusterByCosine,
  entityToEmbeddingText,
  heuristicPreMerge,
  preMerge,
  type Entity,
} from '../src/ai/cluster.js';
import { cosine } from '../src/ai/embeddings.js';

let fail = 0;

// 1. cosine baseline
const cCases: Array<[number[], number[], number, string]> = [
  [[1, 0], [1, 0], 1.0, 'identical'],
  [[1, 0], [0, 1], 0.0, 'orthogonal'],
  [[1, 1], [1, 1], 1.0, 'identical nonzero'],
  [[], [1], 0.0, 'mismatch → 0'],
  [[1, 2, 3], [4, 5, 6], 0.9746, 'classic test'],
];
for (const [a, b, want, label] of cCases) {
  const got = cosine(a, b);
  const ok = Math.abs(got - want) < 1e-3;
  if (!ok) {
    fail++;
    console.log(`FAIL cosine[${label}] got=${got} want=${want}`);
  }
}

// 2. clusterByCosine — build two distinct, semantically-related clusters
// via toy vectors (no live API call), confirm the threshold slider
// behaves: tight threshold → tighter groups, loose → more merged.
const e = (overrides: Partial<Entity>): Entity => ({
  id: overrides.id ?? crypto.randomUUID(),
  name: overrides.name ?? '',
  kind: overrides.kind ?? 'github_star',
  primaryHost: overrides.primaryHost ?? null,
});

// Three "music" entities (close vectors) and three "dev tools" entities
// (close to each other, far from music). With a tight threshold only
// same-bucket pairs link; with a loose threshold music A can link to
// dev tools B and pull everything together.
const music = [
  [1.0, 0.9, 0.0],
  [0.95, 1.0, 0.1],
  [0.9, 0.85, 0.0],
];
const dev = [
  [0.0, 0.1, 1.0],
  [0.1, 0.0, 0.95],
  [0.0, 0.05, 0.9],
];
const ents: Entity[] = [
  e({ id: 'm1', name: 'Bandcamp',  kind: 'github_star',        primaryHost: 'github.com' }),
  e({ id: 'm2', name: 'SoundCloud', kind: 'youtube_subscription', primaryHost: 'youtube.com' }),
  e({ id: 'm3', name: 'Last.fm',   kind: 'bluesky_follow',     primaryHost: 'bsky.app' }),
  e({ id: 'd1', name: 'Vite',      kind: 'github_star',        primaryHost: 'github.com' }),
  e({ id: 'd2', name: 'esbuild',   kind: 'youtube_subscription', primaryHost: 'youtube.com' }),
  e({ id: 'd3', name: 'Bun',       kind: 'bluesky_follow',     primaryHost: 'bsky.app' }),
];
const vecs = [...music, ...dev];

const tight = clusterByCosine(ents, vecs, 0.95);
const tightIds = tight.map(g => g.map(x => x.id).sort()).sort();
const wantTight = [['d1', 'd2', 'd3'], ['m1', 'm2', 'm3']].map(a => a.sort()).sort();
const tightOk = JSON.stringify(tightIds) === JSON.stringify(wantTight);
if (!tightOk) {
  fail++;
  console.log(`FAIL clusterByCosine tight got=${JSON.stringify(tightIds)}`);
}

// Threshold slider: build two entities whose cosine is around 0.5 and
// verify threshold controls linking. Below the value → no link, above → link.
const sliderEnts: Entity[] = [
  e({ id: 's1', name: 'X', kind: 'github_star', primaryHost: 'github.com' }),
  e({ id: 's2', name: 'Y', kind: 'youtube_subscription', primaryHost: 'youtube.com' }),
];
const sliderVecs: number[][] = [[1, 1, 0], [1, 0, 0]];   // cosine = 1/sqrt(2) ≈ 0.7071
const below = clusterByCosine(sliderEnts, sliderVecs, 0.8);
const above = clusterByCosine(sliderEnts, sliderVecs, 0.6);
const sliderOk = below.length === 0 && above.length === 1 && above[0].length === 2;
if (!sliderOk) {
  fail++;
  console.log(`FAIL slider below=${JSON.stringify(below.map(g => g.length))} above=${JSON.stringify(above.map(g => g.length))}`);
}

// 3. Same-kind skip: two same-kind same-vector entities should never link.
const sameKindVecs = [[1, 0], [1, 0]];
const sameKindEnts = [
  e({ id: 'a', name: 'Same A', kind: 'github_star', primaryHost: 'github.com' }),
  e({ id: 'b', name: 'Same B', kind: 'github_star', primaryHost: 'github.com' }),
];
const sameKindGroups = clusterByCosine(sameKindEnts, sameKindVecs, 0.0);
const sameKindOk = sameKindGroups.length === 0;
if (!sameKindOk) {
  fail++;
  console.log(`FAIL same-kind skip got=${JSON.stringify(sameKindGroups.map(g => g.map(x => x.id)))}`);
}

// 4. preMerge dispatcher: no provider → token-overlap fallback path.
//    Use entities that the token path WILL cluster so the fallback is
//    actually exercised.
const tokenEnts: Entity[] = [
  e({ id: 'tg1', name: 'Anthropic', kind: 'github_star',        primaryHost: 'github.com' }),
  e({ id: 'tg2', name: 'Anthropic', kind: 'youtube_subscription', primaryHost: 'youtube.com' }),
  e({ id: 'tg3', name: 'Anthropics Daily', kind: 'bluesky_follow', primaryHost: 'bsky.app' }),
];
const preMergeFallback = await preMerge(tokenEnts, null);
const tokenFallbackOk = preMergeFallback.length >= 1;
if (!tokenFallbackOk) {
  fail++;
  console.log(`FAIL preMerge(null) fallback returned no groups`);
}

// 5. preMerge dispatcher: provider that returns null → token fallback.
const nullProvider = { embed: async () => null };
const preMergeNull = await preMerge(tokenEnts, nullProvider);
const preMergeNullOk = preMergeNull.length >= 1;
if (!preMergeNullOk) {
  fail++;
  console.log(`FAIL preMerge(null-provider) fallback returned no groups`);
}

// 6. entityToEmbeddingText joins name + host
const t1 = entityToEmbeddingText(e({ name: 'Foo', primaryHost: 'www.example.com' }));
const t2 = entityToEmbeddingText(e({ name: 'Bar' }));
const t3 = entityToEmbeddingText(e({ name: 'Baz', primaryHost: null }));
if (t1 !== 'Foo example.com' || t2 !== 'Bar' || t3 !== 'Baz') {
  fail++;
  console.log(`FAIL entityToEmbeddingText got=${JSON.stringify([t1, t2, t3])}`);
}

console.log(`cosine+cluster+dispatcher: ${fail === 0 ? 'OK' : 'FAIL'} (failures=${fail})`);
process.exit(fail ? 1 : 0);