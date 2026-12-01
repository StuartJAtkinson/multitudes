// connectors/meta_horizon.ts — Meta Horizon / Accounts Center export importer.
//
// Meta's "Download your information" (Accounts Center) produces a ZIP whose
// contents vary by locale and release, so this parser is deliberately
// tolerant: it classifies files by NAME, reads fields by ALIAS, and reports
// what it couldn't use rather than throwing. A half-understood export is
// still worth importing; a thrown error is not.
//
// Layers we ingest (and why):
//   profile        — display name, username, past usernames → meta_identity
//   avatars        — identity anchors. An avatar change is a facet signal,
//                    so an avatar is an ENTITY, not a string.
//   connections    — followers/followees. The strongest facet signal in the
//                    whole export: people who co-occur in one world/group
//                    usually belong to one facet.
//   worlds saved   — durable interest (like a subscription) → kind 'following'
//   worlds visited — impression → kind 'consumable'
//
// Layers we deliberately DROP: position/movement telemetry, voice, session
// recordings, chat logs, session lengths. They bloat the archive, add almost
// no facet information, and are the most sensitive data in the export.
//
// Worlds are keyed by platform + world ID (never by name): names collide and
// change, ids don't. Worlds have no Wikidata QID, so they must NOT be pushed
// through resolve:wikidata — the platform id is the anchor.
//
// The Horizon profile is kept in its OWN source types rather than folded
// into "meta": a Facebook friend and a Horizon friend who only ever meet
// in-world are not the same relationship, and merging them destroys the
// facet signal.

import zlib from 'node:zlib';
import { query } from '../db/index.js';

// ── Types ────────────────────────────────────────────────────────────────────

export interface MetaHorizonProfile {
  displayName?: string;
  username?: string;
  pastUsernames: string[];
  avatarIds: string[];
  /** Avatars as entities — an avatar change is a facet signal. */
  avatars: MetaHorizonAvatar[];
}

export interface MetaHorizonAvatar {
  id: string;
  name?: string;
  url?: string;
}

export interface MetaHorizonFriend {
  id: string;
  name: string;
  url?: string;
  relation?: string;
}

export interface MetaHorizonWorld {
  id: string;
  name: string;
  url?: string;
  description?: string;
  timestamp?: string;
}

/** The layers of the export we read. */
type Layer = 'profile' | 'connections' | 'avatars' | 'worlds_visited' | 'worlds_saved';

export interface ParsedMetaHorizon {
  profile: MetaHorizonProfile | null;
  avatars: MetaHorizonAvatar[];
  friends: MetaHorizonFriend[];
  worldsVisited: MetaHorizonWorld[];
  worldsSaved: MetaHorizonWorld[];
  /** Files in the export we didn't recognise and didn't read. */
  ignoredFiles: number;
  /** Files we recognised but couldn't parse (bad JSON, unexpected shape). */
  parseErrors: number;
}

// ── Minimal ZIP reader ───────────────────────────────────────────────────────
//
// Meta hands you a ZIP, and the upload path is a browser → JSON POST, so we
// need the bytes. No unzip dependency: read the central directory, inflate
// each member with zlib. Standard deflate + stored only; ZIP64 and encrypted
// members raise a clear error instead of silently returning garbage.

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

export function readZipEntries(buf: Buffer): Map<string, Buffer> {
  // End-of-central-directory record sits in the last 22 bytes + comment.
  let eocd = -1;
  const floor = Math.max(0, buf.length - 66_000);
  for (let i = buf.length - 22; i >= floor; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a ZIP archive (no end-of-central-directory record)');

  const total = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();

  for (let i = 0; i < total; i++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== CENTRAL_SIG) {
      throw new Error('Corrupt ZIP central directory');
    }
    const flags = buf.readUInt16LE(off + 8);
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);

    if (flags & 0x01) throw new Error(`ZIP entry "${name}" is encrypted`);
    if (compSize === 0xffffffff || localOff === 0xffffffff) {
      throw new Error(`ZIP entry "${name}" needs ZIP64, which this importer does not read`);
    }

    if (buf.readUInt32LE(localOff) !== LOCAL_SIG) {
      throw new Error(`Corrupt ZIP local header for "${name}"`);
    }
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);

    let content: Buffer;
    if (method === 0) content = Buffer.from(raw);
    else if (method === 8) content = zlib.inflateRawSync(raw);
    else throw new Error(`Unsupported ZIP compression method ${method} for "${name}"`);

    out.set(name, content);
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// ── Tolerant field readers ───────────────────────────────────────────────────

type Rec = Record<string, unknown>;

function asRec(v: unknown): Rec | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null;
}

function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function pickString(o: Rec, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number') return String(v);
  }
  return undefined;
}

function pickNum(o: Rec, keys: string[]): number | undefined {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return undefined;
}

function pickArr(o: Rec, keys: string[]): unknown[] {
  for (const k of keys) {
    const v = o[k];
    if (Array.isArray(v)) return v;
  }
  return [];
}

/** Dig a nested object one level down: profile.connections.followers. */
function nested(o: Rec, key: string): Rec | null {
  const v = o[key];
  return asRec(v);
}

// ── Per-layer readers ────────────────────────────────────────────────────────

const NAME_KEYS = ['name', 'display_name', 'displayName', 'title', 'world_name', 'worldName', 'profile_name', 'username'];
const ID_KEYS = ['id', 'uuid', 'user_id', 'userId', 'entity_id', 'fbid', 'vuid', 'world_id', 'worldId', 'object_id', 'key'];
const URL_KEYS = ['url', 'link', 'profile_url', 'profileUrl', 'uri', 'web_url'];
const TS_KEYS = ['saved_at', 'savedAt', 'timestamp', 'created_at', 'createdAt', 'visited_at', 'visitedAt', 'time', 'date'];
const DESC_KEYS = ['description', 'desc', 'summary', 'about'];

function readAvatar(raw: unknown): MetaHorizonAvatar | null {
  if (typeof raw === 'string') return { id: raw, name: raw };
  const o = asRec(raw);
  if (!o) return null;
  const id = pickString(o, ID_KEYS);
  if (!id) return null;
  return { id, name: pickString(o, NAME_KEYS), url: pickString(o, URL_KEYS) };
}

function readFriend(raw: unknown): MetaHorizonFriend | null {
  if (typeof raw === 'string') return { id: raw, name: raw };
  const o = asRec(raw);
  if (!o) return null;
  const name = pickString(o, NAME_KEYS);
  const id = pickString(o, ID_KEYS);
  if (!name && !id) return null;
  return {
    id: id ?? name!,
    name: name ?? id!,
    url: pickString(o, URL_KEYS),
    relation: pickString(o, ['type', 'relation', 'relationship', 'connection_type', 'direction']),
  };
}

function readWorld(raw: unknown): MetaHorizonWorld | null {
  if (typeof raw === 'string') return { id: raw, name: raw };
  const o = asRec(raw);
  if (!o) return null;
  const name = pickString(o, NAME_KEYS);
  const id = pickString(o, ID_KEYS);
  if (!name && !id) return null;
  const ts = pickString(o, TS_KEYS);
  const numeric = pickNum(o, TS_KEYS);
  return {
    id: id ?? name!,
    name: name ?? id!,
    url: pickString(o, URL_KEYS),
    description: pickString(o, DESC_KEYS),
    timestamp: ts ?? (numeric !== undefined ? new Date(numeric).toISOString() : undefined),
  };
}

function readProfile(raw: unknown): MetaHorizonProfile | null {
  const o = asRec(raw);
  if (!o) return null;
  // The profile file may nest the payload one or two levels deep.
  const inner = asRec(o.profile_details) ?? asRec(o.profile) ?? asRec(o.details) ?? o;

  const pastRaw = pickArr(inner, ['past_usernames', 'pastUsernames', 'previous_usernames', 'usernames', 'username_history', 'former_usernames']);
  const pastUsernames = pastRaw
    .map((u) => (typeof u === 'string' ? u : pickString(asRec(u) ?? {}, NAME_KEYS)))
    .filter((u): u is string => !!u);

  const avatarRaw = pickArr(inner, ['avatars', 'avatar_ids', 'avatarIds']);
  const avatars: MetaHorizonAvatar[] = [];
  for (const a of avatarRaw) {
    const av = readAvatar(a);
    if (av) avatars.push(av);
    else if (typeof a === 'string') avatars.push({ id: a, name: a });
  }
  const avatarIds = avatars.map(a => a.id);

  const displayName = pickString(inner, ['display_name', 'displayName', 'name', 'full_name']);
  const username = pickString(inner, ['username', 'user_name', 'handle']);
  if (!displayName && !username && pastUsernames.length === 0 && avatarIds.length === 0) return null;

  return { displayName, username, pastUsernames, avatarIds, avatars };
}

// ── Export reader ────────────────────────────────────────────────────────────

/** Which layer a file in the export belongs to, by file name. */
function classifyFile(path: string): Layer | null {
  const p = path.toLowerCase();
  if (!p.endsWith('.json')) return null;
  if (/profile/.test(p)) return 'profile';
  if (/connection|friend|follow/.test(p)) return 'connections';
  if (/visited/.test(p)) return 'worlds_visited';
  if (/saved/.test(p)) return 'worlds_saved';
  if (/avatar/.test(p)) return 'avatars';
  return null;
}

/**
 * Which layer a SINGLE already-extracted file belongs to, by shape — we only
 * have its contents, not its name, in that case.
 */
function classifyShape(parsed: unknown): Layer | null {
  const rec = asRec(parsed);
  if (rec) {
    if (pickArr(rec, ['followers', 'followees', 'following', 'connections', 'followers_list', 'followee_list', 'following_list']).length) {
      return 'connections';
    }
    if (pickString(rec, ['display_name', 'displayName', 'username', 'user_name'])) return 'profile';
    if (pickArr(rec, ['past_usernames', 'pastUsernames', 'previous_usernames', 'username_history']).length) return 'profile';
    if (pickArr(rec, ['avatars', 'avatar_ids', 'avatarIds']).length) return 'avatars';
    if (pickArr(rec, ['worlds', 'worlds_visited', 'worlds_saved']).length) {
      return /visited/i.test(Object.keys(rec).join(' ')) ? 'worlds_visited' : 'worlds_saved';
    }
    return null;
  }
  if (Array.isArray(parsed)) {
    const first = asRec(parsed[0]);
    if (!first) return null;
    if ('saved_at' in first || 'savedAt' in first) return 'worlds_saved';
    if ('visited_at' in first || 'visitedAt' in first) return 'worlds_visited';
    if ('avatar' in first || 'avatar_id' in first || 'avatarId' in first) return 'avatars';
    if ('world_id' in first || 'worldId' in first) return 'worlds_saved';
    return null;
  }
  return null;
}

export function parseMetaHorizonExport(input: string | Buffer): ParsedMetaHorizon {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  const out: ParsedMetaHorizon = {
    profile: null,
    avatars: [],
    friends: [],
    worldsVisited: [],
    worldsSaved: [],
    ignoredFiles: 0,
    parseErrors: 0,
  };

  const isZip = buf.length >= 4 && buf.readUInt32LE(0) === LOCAL_SIG;
  const files = new Map<string, Buffer>();
  if (isZip) {
    for (const [name, content] of readZipEntries(buf)) files.set(name, content);
  } else {
    files.set('export.json', buf);
  }

  for (const [path, content] of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(content.toString('utf8'));
    } catch {
      // A file we don't recognise AND can't parse is still just "ignored" —
      // but a file we DO recognise and can't parse is a parse error.
      if (isZip && !classifyFile(path)) { out.ignoredFiles++; continue; }
      out.parseErrors++;
      continue;
    }

    const kind = isZip ? classifyFile(path) : classifyShape(parsed);
    if (!kind) { out.ignoredFiles++; continue; }

    try {
      switch (kind) {
        case 'profile': {
          const p = readProfile(parsed);
          if (p) {
            out.profile = p;
            // Avatars usually live inside the profile file. They are entities,
            // not strings — feed them into the avatar layer too.
            for (const a of p.avatars) {
              if (!out.avatars.some(x => x.id === a.id)) out.avatars.push(a);
            }
          }
          break;
        }
        case 'avatars': {
          const arr = Array.isArray(parsed) ? parsed : pickArr(asRec(parsed) ?? {}, ['avatars', 'items', 'data']);
          for (const a of arr) {
            const av = readAvatar(a);
            if (av) out.avatars.push(av);
          }
          break;
        }
        case 'connections': {
          const rec = asRec(parsed);
          // Three shapes: {followers, followees} / {connections:{...}} /
          // a flat array carrying its own `type` per row.
          const buckets: Array<[string, unknown[]]> = [];
          if (rec) {
            const inner = nested(rec, 'connections');
            for (const src of [rec, inner]) {
              if (!src) continue;
              buckets.push(['follower', pickArr(src, ['followers', 'follower_list', 'followers_list'])]);
              buckets.push(['followee', pickArr(src, ['followees', 'following', 'followee_list', 'following_list'])]);
            }
          }
          if (Array.isArray(parsed)) buckets.push(['unknown', parsed]);

          for (const [relation, arr] of buckets) {
            for (const row of arr) {
              const f = readFriend(row);
              if (!f) continue;
              const explicit = f.relation ?? relation;
              out.friends.push({ ...f, relation: explicit === 'unknown' ? undefined : explicit });
            }
          }
          break;
        }
        case 'worlds_visited':
        case 'worlds_saved': {
          const arr = Array.isArray(parsed)
            ? parsed
            : pickArr(asRec(parsed) ?? {}, ['worlds', 'items', 'data', 'results', 'worlds_visited', 'worlds_saved']);
          const bucket = kind === 'worlds_visited' ? out.worldsVisited : out.worldsSaved;
          for (const w of arr) {
            const world = readWorld(w);
            if (world) bucket.push(world);
          }
          break;
        }
      }
    } catch {
      out.parseErrors++;
    }
  }

  return out;
}

// ── Import ───────────────────────────────────────────────────────────────────

/** Synthetic key when the export gives us no URL — never a fake live link. */
function syntheticUrl(kind: string, id: string): string {
  return `meta-horizon://${kind}/${encodeURIComponent(id)}`;
}

/** One row destined for `items`. */
export interface PlannedMetaHorizonItem {
  sourceType: string;
  sourceId: string;
  title: string;
  url: string;
  kind: 'following' | 'consumable';
  description: string | null;
  metadata: Record<string, unknown>;
}

/**
 * The mapping from a parsed export to `items` rows, as a pure function so it
 * can be tested without a database.
 *
 * kind is the taxonomy that matters downstream:
 *   following   — a durable attachment you chose (a friend, an avatar you
 *                 wore, a world you saved). These are the entities the
 *                 facet clusterer should reason about.
 *   consumable  — an impression (a world you visited). Evidence, not identity.
 */
export function planMetaHorizonItems(p: ParsedMetaHorizon): PlannedMetaHorizonItem[] {
  const out: PlannedMetaHorizonItem[] = [];

  for (const f of p.friends) {
    out.push({
      sourceType: 'meta_horizon_friend',
      sourceId: f.id,
      title: f.name,
      url: f.url ?? syntheticUrl('friend', f.id),
      kind: 'following',
      description: null,
      metadata: { relation: f.relation ?? null },
    });
  }

  for (const a of p.avatars) {
    out.push({
      sourceType: 'meta_horizon_avatar',
      sourceId: a.id,
      title: a.name ?? `Avatar ${a.id}`,
      url: a.url ?? syntheticUrl('avatar', a.id),
      kind: 'following',
      description: null,
      metadata: { avatarId: a.id },
    });
  }

  for (const w of p.worldsSaved) {
    out.push({
      sourceType: 'meta_horizon_world_saved',
      sourceId: w.id,
      title: w.name,
      url: w.url ?? syntheticUrl('world', w.id),
      kind: 'following',
      description: w.description ?? null,
      metadata: { savedAt: w.timestamp ?? null, layer: 'worlds_saved' },
    });
  }

  for (const w of p.worldsVisited) {
    out.push({
      sourceType: 'meta_horizon_world_visited',
      sourceId: w.id,
      title: w.name,
      url: w.url ?? syntheticUrl('world', w.id),
      kind: 'consumable',
      description: w.description ?? null,
      metadata: { visitedAt: w.timestamp ?? null, layer: 'worlds_visited' },
    });
  }

  return out;
}

export async function importMetaHorizon(input: string | Buffer): Promise<{
  friends: number;
  avatars: number;
  worldsVisited: number;
  worldsSaved: number;
  profile: boolean;
  ignoredFiles: number;
  parseErrors: number;
}> {
  const p = parseMetaHorizonExport(input);

  const counts = { friends: 0, avatars: 0, worldsVisited: 0, worldsSaved: 0 };
  const seen = new Set<string>();
  const planned = planMetaHorizonItems(p);

  for (const row of planned) {
    const key = `${row.sourceType}|${row.sourceId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await query(
      `INSERT INTO items (title, url, source_type, source_id, description, metadata, kind)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (source_type, source_id) DO UPDATE SET
         title = EXCLUDED.title, url = EXCLUDED.url,
         description = EXCLUDED.description, metadata = EXCLUDED.metadata,
         kind = EXCLUDED.kind, updated_at = NOW()`,
      [row.title.slice(0, 512), row.url, row.sourceType, row.sourceId, row.description, JSON.stringify(row.metadata), row.kind],
    );
    if (row.sourceType === 'meta_horizon_friend') counts.friends++;
    else if (row.sourceType === 'meta_horizon_avatar') counts.avatars++;
    else if (row.sourceType === 'meta_horizon_world_saved') counts.worldsSaved++;
    else if (row.sourceType === 'meta_horizon_world_visited') counts.worldsVisited++;
  }

  // The self-profile is not an entity — it belongs beside the facets, in its
  // own one-row-per-export table.
  let profile = false;
  if (p.profile) {
    await query(
      `INSERT INTO meta_identity (display_name, username, past_usernames, avatar_ids, metadata, exported_at)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, NOW())
       ON CONFLICT (source) DO UPDATE SET
         display_name = EXCLUDED.display_name,
         username = EXCLUDED.username,
         past_usernames = EXCLUDED.past_usernames,
         avatar_ids = EXCLUDED.avatar_ids,
         metadata = EXCLUDED.metadata,
         exported_at = NOW()`,
      [
        p.profile.displayName ?? null,
        p.profile.username ?? null,
        JSON.stringify(p.profile.pastUsernames),
        JSON.stringify(p.profile.avatarIds),
        JSON.stringify({ layer: 'profile' }),
      ],
    );
    profile = true;
  }

  return { ...counts, profile, ignoredFiles: p.ignoredFiles, parseErrors: p.parseErrors };
}
