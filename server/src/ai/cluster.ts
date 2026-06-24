// ponytail: heuristic-only entity clusterer. The LLM refines on top of this.
// No embedding dep, no vector DB. URL host + name token overlap is enough
// to get 80% of the obvious clusters; LLM resolves ambiguity and names them.

export interface Entity {
  id: string;
  name: string;
  kind: string;
  primaryHost?: string | null;
  itemCount?: number;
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
  const buckets = new Map<string, Entity[]>();
  for (const e of entities) {
    const key = e.name.trim().toLowerCase();
    if (!key) continue;
    const list = buckets.get(key) ?? [];
    list.push(e);
    buckets.set(key, list);
  }

  const groups: Entity[][] = [];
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