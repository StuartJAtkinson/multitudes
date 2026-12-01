// meta_horizon.test.ts — runnable self-check for the Meta/Horizon parser.
// Run with: `tsx server/src/connectors/meta_horizon.test.ts`. No DB, no LLM.
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import {
  parseMetaHorizonExport,
  planMetaHorizonItems,
  readZipEntries,
} from './meta_horizon.js';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ok  ${name}`); passed++; }
  catch (e) { console.error(`  FAIL ${name}\n    ${(e as Error).message}`); process.exitCode = 1; }
}

// ── A tiny ZIP writer, so the reader is tested against real bytes ───────────
// CRC is written as 0: our reader doesn't verify it, and the point here is
// the central-directory walk, not the checksum.
function makeZip(files: Array<{ name: string; content: string; deflate?: boolean }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const raw = Buffer.from(f.content, 'utf8');
    const method = f.deflate ? 8 : 0;
    const data = f.deflate ? zlib.deflateRawSync(raw) : raw;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + data.length;
  }

  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, cd, eocd]);
}

// ── Sample export ────────────────────────────────────────────────────────────

const PROFILE_JSON = JSON.stringify({
  profile_details: {
    display_name: 'Stuart Atkinson',
    username: 'stuart.atkinson',
    past_usernames: ['s_atkinson', 'stuartvr'],
    avatars: [{ id: 'av-1', name: 'Cyberlook' }, { id: 'av-2', name: 'Astronaut' }],
  },
});

const CONNECTIONS_JSON = JSON.stringify({
  followers: [{ id: 'f-1', name: 'Ada Lovelace', url: 'https://www.meta.com/horizon/ada' }],
  followees: [{ id: 'f-2', name: 'Grace Hopper' }],
});

const WORLDS_SAVED_JSON = JSON.stringify([
  { id: 'w-1', name: 'The Grid', description: 'a world', saved_at: '2026-09-01T10:00:00Z' },
]);

const WORLDS_VISITED_JSON = JSON.stringify([
  { id: 'w-1', name: 'The Grid', visited_at: '2026-09-02T10:00:00Z' },
  { id: 'w-2', name: 'Void Deck' },
]);

// ── Tests ────────────────────────────────────────────────────────────────────

test('readZipEntries: stored and deflated members both come back intact', () => {
  const zip = makeZip([
    { name: 'a.json', content: '{"a":1}' },
    { name: 'nested/b.json', content: '{"b":2}', deflate: true },
  ]);
  const entries = readZipEntries(zip);
  assert.equal(entries.size, 2);
  assert.equal(entries.get('a.json')!.toString('utf8'), '{"a":1}');
  assert.equal(entries.get('nested/b.json')!.toString('utf8'), '{"b":2}');
});

test('readZipEntries: a non-ZIP buffer is rejected, not silently misread', () => {
  assert.throws(() => readZipEntries(Buffer.from('not a zip at all')), /ZIP/i);
});

test('parse: reads a whole export out of one ZIP', () => {
  const zip = makeZip([
    { name: 'meta_horizon_profile/profile_details.json', content: PROFILE_JSON },
    { name: 'social_connections/connections_details.json', content: CONNECTIONS_JSON, deflate: true },
    { name: 'meta_horizon_worlds/worlds_saved.json', content: WORLDS_SAVED_JSON },
    { name: 'meta_horizon_worlds/worlds_visited.json', content: WORLDS_VISITED_JSON },
    { name: 'meta_horizon_position/position_data.json', content: '[{"x":1,"y":2}]' },
  ]);
  const p = parseMetaHorizonExport(zip);

  assert.equal(p.profile?.displayName, 'Stuart Atkinson');
  assert.equal(p.profile?.username, 'stuart.atkinson');
  assert.deepEqual(p.profile?.pastUsernames, ['s_atkinson', 'stuartvr']);
  assert.deepEqual(p.profile?.avatarIds, ['av-1', 'av-2']);

  assert.equal(p.friends.length, 2);
  assert.equal(p.friends.find(f => f.id === 'f-1')?.name, 'Ada Lovelace');
  assert.equal(p.friends.find(f => f.id === 'f-1')?.relation, 'follower');
  assert.equal(p.friends.find(f => f.id === 'f-2')?.relation, 'followee');

  assert.equal(p.worldsSaved.length, 1);
  assert.equal(p.worldsSaved[0].id, 'w-1');
  assert.equal(p.worldsSaved[0].timestamp, '2026-09-01T10:00:00Z');

  assert.equal(p.worldsVisited.length, 2);
  assert.equal(p.worldsVisited.find(w => w.id === 'w-2')?.name, 'Void Deck');
});

test('parse: telemetry and unknown files are counted, never imported', () => {
  const zip = makeZip([
    { name: 'meta_horizon_position/position_data.json', content: '[{"x":1}]' },
    { name: 'meta_horizon_chat/chat_logs.json', content: '[{"text":"hi"}]' },
    { name: 'random/notes.txt', content: 'hello' },
  ]);
  const p = parseMetaHorizonExport(zip);
  assert.equal(p.friends.length, 0);
  assert.equal(p.worldsVisited.length, 0);
  assert.equal(p.worldsSaved.length, 0);
  assert.equal(p.ignoredFiles, 3);
  assert.equal(p.parseErrors, 0);
});

test('parse: a malformed JSON file is a parse error, not a crash', () => {
  const zip = makeZip([{ name: 'meta_horizon_worlds/worlds_saved.json', content: '{not json' }]);
  const p = parseMetaHorizonExport(zip);
  assert.equal(p.parseErrors, 1);
  assert.equal(p.worldsSaved.length, 0);
});

test('parse: a flat connections array keeps its own per-row type', () => {
  const flat = JSON.stringify([
    { id: 'x-1', name: 'Alan Turing', type: 'follower' },
    { id: 'x-2', name: 'Katherine Johnson', type: 'followee' },
  ]);
  const zip = makeZip([{ name: 'social_connections/connections_details.json', content: flat }]);
  const p = parseMetaHorizonExport(zip);
  assert.equal(p.friends.length, 2);
  assert.equal(p.friends.find(f => f.id === 'x-1')?.relation, 'follower');
  assert.equal(p.friends.find(f => f.id === 'x-2')?.relation, 'followee');
});

test('parse: a bare JSON file (already extracted) works too', () => {
  const p = parseMetaHorizonExport(WORLDS_SAVED_JSON);
  assert.equal(p.worldsSaved.length, 1);
  assert.equal(p.worldsSaved[0].name, 'The Grid');
});

test('plan: friends, avatars and saved worlds are "following"; visited worlds are "consumable"', () => {
  const zip = makeZip([
    { name: 'meta_horizon_profile/profile_details.json', content: PROFILE_JSON },
    { name: 'social_connections/connections_details.json', content: CONNECTIONS_JSON },
    { name: 'meta_horizon_worlds/worlds_saved.json', content: WORLDS_SAVED_JSON },
    { name: 'meta_horizon_worlds/worlds_visited.json', content: WORLDS_VISITED_JSON },
  ]);
  const items = planMetaHorizonItems(parseMetaHorizonExport(zip));
  const kindOf = (st: string) => items.filter(i => i.sourceType === st).map(i => i.kind);

  assert.deepEqual(kindOf('meta_horizon_friend'), ['following', 'following']);
  assert.deepEqual(kindOf('meta_horizon_avatar'), ['following', 'following']);
  assert.deepEqual(kindOf('meta_horizon_world_saved'), ['following']);
  assert.deepEqual(kindOf('meta_horizon_world_visited'), ['consumable', 'consumable']);
});

test('plan: worlds are keyed by platform id, never by name', () => {
  const zip = makeZip([{ name: 'meta_horizon_worlds/worlds_saved.json', content: WORLDS_SAVED_JSON }]);
  const items = planMetaHorizonItems(parseMetaHorizonExport(zip));
  assert.equal(items[0].sourceId, 'w-1');
  assert.equal(items[0].title, 'The Grid');
});

test('plan: an item with no URL gets a synthetic key, never a fake live link', () => {
  const zip = makeZip([
    { name: 'social_connections/connections_details.json', content: CONNECTIONS_JSON },
  ]);
  const items = planMetaHorizonItems(parseMetaHorizonExport(zip));
  const ada = items.find(i => i.sourceId === 'f-1')!;
  assert.equal(ada.url, 'https://www.meta.com/horizon/ada');
  const grace = items.find(i => i.sourceId === 'f-2')!;
  assert.match(grace.url, /^meta-horizon:\/\/friend\//);
});

console.log(`\n${passed} passed`);
