// ponytail: one-shot self-check for heuristicPreMerge prefix guard + phase-1
// exact-key merge. Run with: npx tsx scripts/check-cluster-guards.ts
import { heuristicPreMerge, isPrefixCollision, type Entity } from '../src/ai/cluster.js';

const e = (overrides: Partial<Entity>): Entity => ({
  id: overrides.id ?? crypto.randomUUID(),
  name: overrides.name ?? '',
  kind: overrides.kind ?? 'github_star',
  primaryHost: overrides.primaryHost ?? null,
});

const eq = (a: string, b: string) => a === b;

// 1. isPrefixCollision cases
const prefixCases: Array<[string, string, boolean, string]> = [
  ['Jellyfin', 'Jellyfin Rewind', true, 'token-prefix "Jellyfin Rewind"'],
  ['Jellyfin Rewind', 'Jellyfin', true, 'token-prefix reverse'],
  ['Anthropic', 'Anthropics Weekly', true, 'contiguous prefix with "s" then word'],
  ['Anthropics', 'Anthropics Daily', true, 'contiguous prefix'],
  ['Anthropic', 'Anthropic', false, 'identical — no collision'],
  ['Hub', 'GitHub', false, 'Hub is not a leading prefix'],
  ['GitHub', 'GitHub Stars', true, 'leading token prefix'],
  ['Foo', 'Foobar', true, 'contiguous prefix'],
  ['Foobar', 'Foo', true, 'reverse contiguous'],
  ['', 'Anything', false, 'empty short-circuits'],
];

let prefixFail = 0;
for (const [a, b, want, label] of prefixCases) {
  const got = isPrefixCollision(a, b);
  if (got !== want) {
    prefixFail++;
    console.log(`FAIL [${label}] isPrefixCollision(${JSON.stringify(a)}, ${JSON.stringify(b)}) = ${got}, want ${want}`);
  }
}
console.log(`prefix-guard: ${prefixCases.length - prefixFail}/${prefixCases.length} pass`);

// 2. heuristicPreMerge: phase-1 exact-key merge runs before token-overlap.
const jf1 = e({ id: '1', name: 'Jellyfin', kind: 'github_star', primaryHost: 'github.com' });
const jf2 = e({ id: '2', name: 'Jellyfin', kind: 'youtube_subscription', primaryHost: 'youtube.com' });
const jf3 = e({ id: '3', name: 'Jellyfin Rewind', kind: 'bluesky_follow', primaryHost: 'bsky.app' });
const an1 = e({ id: '4', name: 'Anthropic', kind: 'github_star', primaryHost: 'github.com' });
const an2 = e({ id: '5', name: 'Anthropic', kind: 'youtube_subscription', primaryHost: 'youtube.com' });

const groups = heuristicPreMerge([jf1, jf2, jf3, an1, an2]);
const findGroup = (id: string) => groups.find(g => g.some(x => x.id === id));

// Phase-1 exact merges: same host + same name, different kind
const exactJellyfin = findGroup('1');
const exactAnthropic = findGroup('4');
const exactOk =
  !!exactJellyfin && exactJellyfin.length === 2 && exactJellyfin.some(x => x.id === '1') && exactJellyfin.some(x => x.id === '2') &&
  !!exactAnthropic && exactAnthropic.length === 2 && exactAnthropic.some(x => x.id === '4') && exactAnthropic.some(x => x.id === '5');

// Prefix-collision guard: jf3 ("Jellyfin Rewind") must NOT be merged with
// jf1/jf2 via the token-overlap pass — different host, different name, but
// prefix-shaped. (It would have merged before this change.)
const jf3InExact = !!findGroup('3');
const prefixGuardOk = !jf3InExact;

console.log(`exact-key merge: ${exactOk ? 'OK' : 'FAIL'}`);
console.log(`prefix guard:    ${prefixGuardOk ? 'OK' : 'FAIL'}`);

if (prefixFail || !exactOk || !prefixGuardOk) process.exit(1);
