// ponytail: heuristic-only entity clusterer. The LLM refines on top of this.
// No embedding dep, no vector DB. URL host + name token overlap is enough
// to get 80% of the obvious clusters; LLM resolves ambiguity and names them.
//
// Optional upgrade: when an EmbeddingsProvider is supplied (e.g. OpenAI-
// compatible), preMerge() swaps the token-overlap union-find for a
// thresholded cosine union-find — same connected-components shape, sharper
// semantic similarity. Borrowed from git-suite's `services/cluster.py` +
// `services/embeddings.py` pattern: cosine + tunable threshold + union-find.

import type { Embedding, EmbeddingsProvider } from './embeddings.js';
import { cosine } from './embeddings.js';

export interface Entity {
  id: string;
  name: string;
  kind: string;
  primaryHost?: string | null;
  itemCount?: number;
  wikidataQid?: string | null;
}

export interface ProposedFacet {
  name: string;
  entityIds: string[];
  channels: Record<string, 'needed' | 'unnecessary'>;
  rationale: string;
}

// Known platforms we want to flag per facet. Cheap + explicit beats asking
// the LLM "what platforms exist" every time.
const KNOWN_CHANNELS = [
  'instagram', 'linkedin', 'researchgate', 'twitter', 'bluesky',
  'youtube', 'github', 'facebook', 'mastodon', 'tiktok', 'reddit',
];

function hostTokens(host: string | null | undefined): string[] {
  if (!host) return [];
  return host.toLowerCase().replace(/^www\./, '').split(/[.\-]/).filter(t => t.length > 2);
}

function nameTokens(name: string): string[] {
  return name.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(t => t.length > 2);
}

function overlap(a: string[], b: string[]): number {
  const set = new Set(a);
  return b.filter(t => set.has(t)).length;
}

/**
 * Group entities by shared URL host, then greedily merge small groups that
 * share name tokens with a larger one. Entities with no host go to a single
 * "ungrouped" bucket for the LLM to sort out.
 */
export function heuristicCluster(entities: Entity[]): Entity[][] {
  const byHost = new Map<string, Entity[]>();
  const ungrouped: Entity[] = [];

  for (const e of entities) {
    const host = e.primaryHost;
    if (host && host.length > 4) {
      const list = byHost.get(host) ?? [];
      list.push(e);
      byHost.set(host, list);
    } else {
      ungrouped.push(e);
    }
  }

  const groups: Entity[][] = [...byHost.values()];
  // Merge singletons into the largest group that shares >= 1 name token.
  for (const e of ungrouped) {
    const tokens = nameTokens(e.name);
    if (tokens.length === 0) {
      groups.push([e]); // truly alone
      continue;
    }
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (g.length < 2) continue;
      const score = g.reduce((acc, ge) => acc + overlap(tokens, nameTokens(ge.name)), 0);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && bestScore > 0) {
      groups[bestIdx].push(e);
    } else {
      groups.push([e]);
    }
  }

  // Drop empty / single-entity groups smaller than 3 items total — LLM will
  // not improve on them; better to surface as "unclustered" to the user.
  return groups.filter(g => g.length > 1 || (g[0]?.itemCount ?? 0) >= 3);
}

export function knownChannels(): string[] {
  return KNOWN_CHANNELS;
}

/**
 * Fuzzy false-positive guard. Returns true when one name is a strict prefix
 * of the other with at least one extra trailing token — the shape of
 * "Jellyfin" / "Jellyfin Rewind", "Anthropic" / "Anthropics Weekly". Pure
 * prefix collisions (e.g. "Foo" / "Foobar" — one name IS the other plus a
 * single concatenated word, no separator) are also caught.
 *
 * ponytail: a name is "contiguous prefix" if it matches from index 0 with
 * no boundary between — that's how GitHub owner "anthropics" looks in
 * practice when one extractor reports "anthropics" and another
 * "anthropics-daily". Token-based prefix (one word extends another) is the
 * other shape. Both signal "different things that share a name fragment".
 */
export function isPrefixCollision(a: string, b: string): boolean {
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  if (na === nb) return false;
  if (!na || !nb) return false;

  // Contiguous prefix: "anthropics" vs "anthropics-daily" / "anthropics_rewind"
  if (nb.startsWith(na) && nb.length > na.length) return true;
  if (na.startsWith(nb) && na.length > nb.length) return true;

  // Token-based: every token of the shorter appears as the leading tokens
  // of the longer. "Jellyfin" + "Jellyfin Rewind" matches; "Anthropic" +
  // "Anthropic Labs Podcast" matches; "Hub" + "GitHub" does not (Hub is
  // not a leading-token prefix).
  const ta = nameTokens(na);
  const tb = nameTokens(nb);
  if (ta.length === 0 || tb.length === 0) return false;
  const [shorter, longer] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (shorter.length === longer.length) return false; // same token count but not equal — different shapes
  for (let i = 0; i < shorter.length; i++) {
    if (shorter[i] !== longer[i]) return false;
  }
  return true;
}

/**
 * Dedupe candidate finder. Pairs of unassigned entities that look like the
 * same external thing on different platforms. The LLM confirm/refine pass
 * runs on top of these — we just surface the obvious ones so the model
 * doesn't waste tokens scanning all 3,500 entities pairwise.
 *
 * Signals, in order of strength:
 *  1. Identical name (case-insensitive, trimmed) across distinct source_types
 *     — but the backfill keys by source_type, so this fires when the SAME
 *     name string was extracted from two different platforms. Example:
 *     github owner "anthropics" + bluesky handle "anthropics.bsky.social"
 *     both surface as `name = "anthropics"`.
 *  2. Name token overlap >= 1 across distinct source_types — catches
 *     "Anthropic" + "anthropics" + "@anthropic" with shared tokens.
 *  3. Same primaryHost second-level domain with name overlap — catches
 *     the band whose personal site lives at anthropic.com and whose
 *     youtube is "youtube.com/@anthropic".
 *
 * Returns groups of >= 2 entities, each group being one proposed merge.
 * ponytail: O(n²) over unassigned entities; cheap up to a few thousand,
 * swap for blocking + minhash if/when the dataset is 10x larger.
 */
export function heuristicPreMerge(entities: Entity[]): Entity[][] {
  // Phase 1 (cheap exact): (host, normalized-name) keys. Two entities that
  // point at the same host AND match exactly on the normalized name string
  // are an unambiguous merge — no reason to spend LLM tokens on them.
  // ponytail: keyed by host + name, not URL, because Entity doesn't carry
  // the full URL — primaryHost is the most specific structural signal we
  // have at this layer. Items.sampleUrls is fetched by the caller for the
  // LLM pass only.
  const exactGroups: Entity[][] = [];
  const exactKey = (e: Entity): string | null => {
    const host = e.primaryHost?.toLowerCase().replace(/^www\./, '');
    if (!host) return null;
    const name = e.name.trim().toLowerCase();
    if (!name) return null;
    return `${host}::${name}`;
  };
  const exactBuckets = new Map<string, Entity[]>();
  for (const e of entities) {
    const k = exactKey(e);
    if (!k) continue;
    const list = exactBuckets.get(k) ?? [];
    list.push(e);
    exactBuckets.set(k, list);
  }
  for (const list of exactBuckets.values()) {
    if (list.length < 2) continue;
    // Same-host + same-name across distinct kinds is a confident merge.
    // Same-kind same-key means the backfill duplicated within one platform.
    const distinctKinds = new Set(list.map(e => e.kind));
    if (distinctKinds.size < 2) continue;
    exactGroups.push(list);
  }

  const exactKeysCovered = new Set<string>();
  for (const g of exactGroups) for (const e of g) exactKeysCovered.add(e.id);

  const remaining = entities.filter(e => !exactKeysCovered.has(e.id));

  const buckets = new Map<string, Entity[]>();
  for (const e of remaining) {
    const key = e.name.trim().toLowerCase();
    if (!key) continue;
    const list = buckets.get(key) ?? [];
    list.push(e);
    buckets.set(key, list);
  }

  const groups: Entity[][] = [...exactGroups];
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    // Only merge across DISTINCT source_types. Two github stars with the
    // same name are already deduplicated by the backfill's (source, name)
    // cache; pairs within a single source_type mean a backfill bug, not a
    // real cross-source match.
    const sourceTypes = new Set(list.map(e => e.kind));
    // No kind signal distinguishes platform, but we do have the entity's
    // items' host stored separately on the caller side. To stay generic
    // here, fall back to "any pair where tokens overlap" — the LLM has
    // primary_host + sample urls to reject false positives.
    const tokens = new Set(nameTokens(list[0].name));
    if (tokens.size === 0) continue;
    const sameKind = list.every(e => e.kind === list[0].kind);
    if (sameKind) continue; // skip same-kind, same-name (probably a backfill dup)
    groups.push(list);
    void sourceTypes; // (referenced for clarity; LLM does the final say)
  }

  // Token-overlap pairs across distinct entities. Single-link clustering:
  // build a graph, take connected components of size >= 2.
  const tokenIndex = new Map<string, Entity[]>();
  for (const e of entities) {
    for (const t of nameTokens(e.name)) {
      const list = tokenIndex.get(t) ?? [];
      list.push(e);
      tokenIndex.set(t, list);
    }
  }

  const parent = new Map<string, string>();
  const find = (id: string): string => {
    const p = parent.get(id);
    if (!p || p === id) { parent.set(id, id); return id; }
    const r = find(p);
    parent.set(id, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const e of entities) parent.set(e.id, e.id);

  for (const list of tokenIndex.values()) {
    for (let i = 1; i < list.length; i++) {
      // Skip same-name same-kind pairs (handled above / by backfill).
      if (list[i].kind === list[0].kind && list[i].name === list[0].name) continue;
      // Need at least 2 distinct kinds to be a meaningful cross-source
      // candidate — within-kind token overlap is usually a partial name
      // collision the LLM will reject anyway.
      if (list[i].kind === list[0].kind) continue;
      // Fuzzy false-positive guard: token overlap alone happily merges
      // "Jellyfin" with "Jellyfin Rewind" or "Anthropic" with "Anthropics
      // Weekly". Skip pairs where one normalized name is a strict prefix
      // of the other and the shorter name isn't itself contained as a
      // standalone token in the longer. This is the homelab-designer
      // NEVER_MERGE discipline applied to the token-union pass.
      if (isPrefixCollision(list[0].name, list[i].name)) continue;
      union(list[0].id, list[i].id);
    }
  }

  const comps = new Map<string, Entity[]>();
  for (const e of entities) {
    const r = find(e.id);
    const list = comps.get(r) ?? [];
    list.push(e);
    comps.set(r, list);
  }
  for (const c of comps.values()) {
    if (c.length < 2) continue;
    // Skip if everything in the component shares both kind AND name —
    // that's a backfill duplicate, not a cross-source merge.
    const allSameKind = c.every(e => e.kind === c[0].kind);
    if (allSameKind) continue;
    groups.push(c);
  }

  // De-dupe groups: an entity that ended up in both the name-bucket pass
  // and the token-union pass would surface twice. Merge any two groups
  // sharing an entity id into one.
  const groupByEntity = new Map<string, number>();
  groups.forEach((g, i) => g.forEach(e => groupByEntity.set(e.id, i)));
  const merged: Entity[][] = [];
  const seen = new Set<number>();
  for (let i = 0; i < groups.length; i++) {
    if (seen.has(i)) continue;
    const acc = [...groups[i]];
    seen.add(i);
    for (let j = i + 1; j < groups.length; j++) {
      if (seen.has(j)) continue;
      if (groups[j].some(e => acc.some(a => a.id === e.id))) {
        for (const e of groups[j]) if (!acc.some(a => a.id === e.id)) acc.push(e);
        seen.add(j);
      }
    }
    merged.push(acc);
  }

  return merged;
}

/**
 * Embed an entity for cosine clustering. Combines name + host into a single
 * short string — the embedding model carries the rest. ponytail: not a
 * sentence, not a paragraph — embedding similarity benefits from
 * representative tokens, not verbose descriptions.
 */
export function entityToEmbeddingText(e: Entity): string {
  const host = e.primaryHost?.replace(/^www\./, '') ?? '';
  return [e.name, host].filter(Boolean).join(' ').trim();
}

/**
 * Cosine threshold union-find. Single-link clustering: union any pair whose
 * cosine >= threshold, then return connected components of size >= 2 that
 * span >= 2 distinct kinds (same-kind same-cluster is the backfill's job).
 *
 * Borrowed from git-suite's `services/cluster.py` discipline: same shape,
 * tunable tightness slider (the threshold), no LLM in the loop — the LLM
 * confirm/refine pass runs on top.
 *
 * O(n²) — fine up to a few thousand entities. Swap for blocking + minhash
 * if the dataset is 10x larger.
 */
export function clusterByCosine(
  entities: Entity[],
  vectors: Embedding[],
  threshold: number,
): Entity[][] {
  if (entities.length !== vectors.length) {
    throw new Error(`entities (${entities.length}) and vectors (${vectors.length}) length mismatch`);
  }

  const parent = new Map<string, string>();
  const find = (id: string): string => {
    const p = parent.get(id);
    if (!p || p === id) { parent.set(id, id); return id; }
    const r = find(p);
    parent.set(id, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const e of entities) parent.set(e.id, e.id);

  for (let i = 0; i < entities.length; i++) {
    for (let j = i + 1; j < entities.length; j++) {
      // Only cross-kind pairs are real merge candidates; same-kind
      // similarity within one platform is the backfill's problem.
      if (entities[i].kind === entities[j].kind) continue;
      const sim = cosine(vectors[i], vectors[j]);
      if (sim >= threshold) union(entities[i].id, entities[j].id);
    }
  }

  const comps = new Map<string, Entity[]>();
  for (const e of entities) {
    const r = find(e.id);
    const list = comps.get(r) ?? [];
    list.push(e);
    comps.set(r, list);
  }
  const groups: Entity[][] = [];
  for (const c of comps.values()) {
    if (c.length < 2) continue;
    const distinctKinds = new Set(c.map(e => e.kind));
    if (distinctKinds.size < 2) continue;
    groups.push(c);
  }
  return groups;
}

/**
 * Dispatcher: try the cosine path when an EmbeddingsProvider is supplied
 * AND returns vectors. Falls back to the token-overlap heuristicPreMerge
 * when embeddings aren't available (no API key, fetch failed, etc.).
 *
 * ponytail: threshold defaults to 0.78 — git-suite's "ok" margin band.
 * Raise toward 0.90 for fewer, tighter clusters; drop to 0.65 for more
 * permissive grouping. Surface as a UI slider when there's a reason to.
 */
export async function preMerge(
  entities: Entity[],
  provider?: EmbeddingsProvider | null,
  threshold = 0.78,
): Promise<Entity[][]> {
  if (!provider) return heuristicPreMerge(entities);
  const texts = entities.map(entityToEmbeddingText).filter(Boolean);
  const vectors = await provider.embed(texts);
  if (!vectors || vectors.length !== entities.length) {
    return heuristicPreMerge(entities);
  }
  return clusterByCosine(entities, vectors, threshold);
}