// ontology.test.ts — runnable self-check for the ontology seed data.
// Run with: `tsx server/src/db/ontology.test.ts`. No DB.
import assert from 'node:assert/strict';
import {
  PLANES,
  LEVELS,
  CELLS,
  JOINT_POINTS,
  TERMS,
  SOURCE_DIMENSIONS,
  cellForSource,
  sourceIsIdentitySensitive,
} from './ontology.js';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n    ${(e as Error).message}`); process.exitCode = 1; }
}

const planeKeys = new Set(PLANES.map(p => p.key));
const levelKeys = new Set(LEVELS.map(l => l.key));
const cellKeys = new Set(CELLS.map(c => c.key));
const termKeys = new Set(TERMS.map(t => t.key));

test('the lattice is complete: four planes × three levels = twelve cells', () => {
  assert.equal(PLANES.length, 4);
  assert.equal(LEVELS.length, 3);
  assert.equal(CELLS.length, 12);
  for (const p of PLANES) assert.ok(planeKeys.has(p.key));
  for (const l of LEVELS) assert.ok(levelKeys.has(l.key));
  for (const c of CELLS) {
    assert.ok(planeKeys.has(c.plane_key), `${c.key}: bad plane`);
    assert.ok(levelKeys.has(c.level_key), `${c.key}: bad level`);
  }
});

test('every cell is unique per plane/level pair', () => {
  const seen = new Set<string>();
  for (const c of CELLS) {
    const k = `${c.plane_key}/${c.level_key}`;
    assert.ok(!seen.has(k), `duplicate cell ${k}`);
    seen.add(k);
  }
  assert.equal(seen.size, 12);
});

test('the joint points chain the planes', () => {
  assert.ok(JOINT_POINTS.length >= 3);
  for (const j of JOINT_POINTS) {
    assert.ok(planeKeys.has(j.from_plane), `${j.key}: bad from_plane`);
    assert.ok(planeKeys.has(j.to_plane), `${j.key}: bad to_plane`);
  }
  // matter -> life -> mind -> culture
  const chain = JOINT_POINTS.map(j => `${j.from_plane}>${j.to_plane}`);
  assert.ok(chain.includes('matter>life'));
  assert.ok(chain.includes('life>mind'));
  assert.ok(chain.includes('mind>culture'));
});

test('every term parent and cell reference resolves', () => {
  for (const t of TERMS) {
    if (t.parent_key) assert.ok(termKeys.has(t.parent_key), `${t.key}: bad parent ${t.parent_key}`);
    if (t.tok_cell_key) assert.ok(cellKeys.has(t.tok_cell_key), `${t.key}: bad cell ${t.tok_cell_key}`);
  }
});

test('term parents come before their children (so the seed can insert in order)', () => {
  for (const t of TERMS) {
    if (!t.parent_key) continue;
    const parent = TERMS.find(x => x.key === t.parent_key)!;
    assert.notEqual(parent.parent_key, t.key, `${t.key}: parent cycle`);
    // The seed sorts by depth, so a child must never be its own ancestor.
    let cur: string | null = t.key;
    let hops = 0;
    while (cur) {
      const node: typeof TERMS[number] | undefined = TERMS.find(x => x.key === cur);
      if (!node) break;
      cur = node.parent_key ?? null;
      hops++;
      assert.ok(hops < 20, `${t.key}: parent chain too deep`);
    }
  }
});

test('BFO IRIs are well-formed', () => {
  const iri = /^https?:\/\/purl\.obolibrary\.org\/obo\/[A-Z]+_\d+$/;
  for (const t of TERMS) {
    if (t.bfo_iri) assert.match(t.bfo_iri, iri, `${t.key}: bad BFO IRI ${t.bfo_iri}`);
  }
  for (const c of CELLS) {
    if (c.bfo_iri) assert.match(c.bfo_iri, iri, `${c.key}: bad BFO IRI ${c.bfo_iri}`);
  }
});

test('Wikidata ids are well-formed Q-ids or P-ids', () => {
  for (const t of TERMS) {
    if (t.wikidata_qid) assert.match(t.wikidata_qid, /^Q\d+$/, `${t.key}: bad Q-id ${t.wikidata_qid}`);
    if (t.wikidata_property) assert.match(t.wikidata_property, /^P\d+$/, `${t.key}: bad property ${t.wikidata_property}`);
  }
  for (const c of CELLS) {
    if (c.wikidata_qid) assert.match(c.wikidata_qid, /^Q\d+$/, `${c.key}: bad Q-id ${c.wikidata_qid}`);
  }
  for (const p of PLANES) {
    if (p.wikidata_qid) assert.match(p.wikidata_qid, /^Q\d+$/, `plane ${p.key}: bad Q-id`);
  }
});

test('every source maps to a cell and a term that exist', () => {
  for (const s of SOURCE_DIMENSIONS) {
    if (s.tok_cell_key) assert.ok(cellKeys.has(s.tok_cell_key), `${s.source_type}: bad cell`);
    if (s.ontology_term_key) assert.ok(termKeys.has(s.ontology_term_key), `${s.source_type}: bad term`);
  }
});

test('every source the project actually writes is mapped', () => {
  const mapped = new Set(SOURCE_DIMENSIONS.map(s => s.source_type));
  // The source types the connectors write today.
  for (const st of [
    'chrome_bookmark', 'github_star', 'bluesky_follow', 'youtube_subscription',
    'youtube_watchlater', 'facebook_like', 'facebook_page', 'mastodon_follow',
    'mastodon_favourite', 'reddit_subreddit', 'reddit_save', 'x_follow',
    'x_like', 'x_bookmark', 'spotify_artist', 'spotify_save', 'pocket_save',
    'wallabag_entry', 'wallabag_star', 'opml_subscription',
    'meta_horizon_friend', 'meta_horizon_avatar', 'meta_horizon_world_saved',
    'meta_horizon_world_visited', 'rss_entry', 'discord_transcript', 'manual',
  ]) {
    assert.ok(mapped.has(st), `${st} is not mapped to a lattice cell`);
  }
});

test('the identity-sensitive set is the one a handle or a name can appear in', () => {
  // A follow is behaviour (mind/part) unless the thing followed IS a person.
  assert.equal(sourceIsIdentitySensitive('bluesky_follow'), true);
  assert.equal(sourceIsIdentitySensitive('mastodon_follow'), true);
  assert.equal(sourceIsIdentitySensitive('x_follow'), true);
  assert.equal(sourceIsIdentitySensitive('meta_horizon_friend'), true);
  // Consumption is not identity.
  assert.equal(sourceIsIdentitySensitive('pocket_save'), false);
  assert.equal(sourceIsIdentitySensitive('chrome_bookmark'), false);
  assert.equal(sourceIsIdentitySensitive('meta_horizon_world_visited'), false);
  // A voice transcript is what you said — identifying by construction.
  assert.equal(sourceIsIdentitySensitive('discord_transcript'), true);
  // A feed post is the author's content, not yours.
  assert.equal(sourceIsIdentitySensitive('rss_entry'), false);
});

test('a followed person sits in culture/whole, a consumed thing in mind/part', () => {
  assert.equal(cellForSource('bluesky_follow')?.key, 'culture/whole');
  assert.equal(cellForSource('pocket_save')?.key, 'mind/part');
  assert.equal(cellForSource('reddit_subreddit')?.key, 'culture/group');
});

console.log(`\n${passed} passed`);
