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