import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import { heuristicCluster, knownChannels, preMerge, type Entity, type ProposedFacet } from '../ai/cluster.js';
import { openAICompatProvider } from '../ai/embeddings.js';
import { complete as callLLM, extractJson } from '../ai/llm.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const router = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// GET /api/facets — list all facets, with entity count per facet. The count
// drives the sidebar badge and the "Suggest" enable check (anchors = facets
// with at least one bound entity).
router.get('/', async (_req, res) => {
  try {
    const result = await query(
      `SELECT f.*, COALESCE(c.cnt, 0) AS "entityCount"
       FROM facets f
       LEFT JOIN (
         SELECT facet_id, COUNT(*)::int AS cnt
         FROM entities
         WHERE facet_id IS NOT NULL
         GROUP BY facet_id
       ) c ON c.facet_id = f.id
       ORDER BY f.name`
    );
    res.json(result.rows);
  } catch (error) {
    console.error('[facets] list failed:', error);
    res.status(500).json({ error: 'Failed to list facets' });
  }
});

// GET /api/facets/:id — single facet
router.get('/:id', async (req, res) => {
  try {
    const result = await query('SELECT * FROM facets WHERE id = $1', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Facet not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('[facets] get failed:', error);
    res.status(500).json({ error: 'Failed to fetch facet' });
  }
});

// PATCH /api/facets/:id — edit name/email/channels/apps. Any subset.
const patchFacetSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  email: z.string().email().nullable().optional(),
  channels: z.record(z.enum(['needed', 'unnecessary'])).optional(),
  apps: z.array(z.string()).optional(),
});

router.patch('/:id', async (req, res) => {
  try {
    const input = patchFacetSchema.parse(req.body);
    const updates: string[] = [];
    const params: unknown[] = [req.params.id];

    if (input.name !== undefined) {
      params.push(input.name);
      updates.push(`name = $${params.length}`);
    }
    if (input.email !== undefined) {
      params.push(input.email);
      updates.push(`email = $${params.length}`);
    }
    if (input.channels !== undefined) {
      params.push(JSON.stringify(input.channels));
      updates.push(`channels = $${params.length}::jsonb`);
    }
    if (input.apps !== undefined) {
      params.push(JSON.stringify(input.apps));
      updates.push(`apps = $${params.length}::jsonb`);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    const result = await query(
      `UPDATE facets SET ${updates.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
      params
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Facet not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation error', details: error.errors });
    }
    console.error('[facets] patch failed:', error);
    res.status(500).json({ error: 'Failed to update facet' });
  }
});

// DELETE /api/facets/:id — drop facet. entities.facet_id is ON DELETE SET NULL
// so assigned entities go back to the unassigned pool automatically.
router.delete('/:id', async (req, res) => {
  try {
    const result = await query('DELETE FROM facets WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Facet not found' });
    }
    res.json({ success: true });
  } catch (error) {
    console.error('[facets] delete failed:', error);
    res.status(500).json({ error: 'Failed to delete facet' });
  }
});

// POST /api/facets/:id/assign — bind entities to this facet. Marks them decided
// so the suggest loop treats them as anchors on the next pass.
const assignSchema = z.object({
  entityIds: z.array(z.string().uuid()).min(1),
});

router.post('/:id/assign', async (req, res) => {
  try {
    const input = assignSchema.parse(req.body);
    // Cheap existence guard so a typo returns 404 not 0 rows updated.
    const facet = await query('SELECT id FROM facets WHERE id = $1', [req.params.id]);
    if (facet.rows.length === 0) {
      return res.status(404).json({ error: 'Facet not found' });
    }
    const result = await query(
      `UPDATE entities SET facet_id = $1, decided = true, updated_at = NOW()
       WHERE id = ANY($2::uuid[]) AND facet_id IS NULL
       RETURNING id`,
      [req.params.id, input.entityIds]
    );
    res.json({ success: true, assigned: result.rowCount });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation error', details: error.errors });
    }
    console.error('[facets] assign failed:', error);
    res.status(500).json({ error: 'Failed to assign entities' });
  }
});

// POST /api/facets/:id/unassign — clear facet_id for the given entities. Drops
// `decided` so the suggest loop will re-cluster them on the next pass.
router.post('/:id/unassign', async (req, res) => {
  try {
    const input = assignSchema.parse(req.body);
    const result = await query(
      `UPDATE entities SET facet_id = NULL, decided = FALSE, updated_at = NOW()
       WHERE id = ANY($1::uuid[]) AND facet_id = $2
       RETURNING id`,
      [input.entityIds, req.params.id]
    );
    res.json({ success: true, unassigned: result.rowCount });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation error', details: error.errors });
    }
    console.error('[facets] unassign failed:', error);
    res.status(500).json({ error: 'Failed to unassign entities' });
  }
});

interface AnchorFacet {
  id: string;
  name: string;
  email: string | null;
  channels: Record<string, 'needed' | 'unnecessary'>;
}

export interface ProposedMerge {
  keepId: string;
  mergeIds: string[];
  confidence: 'high' | 'medium' | 'wikidata';
  rationale: string;
}

interface SuggestResponse {
  facets: ProposedFacet[];
  unassigned: string[];
  source: 'llm' | 'heuristic';
  anchors: AnchorFacet[];
  dedupe: ProposedMerge[];
}

interface ClusterLLMResponse {
  facets: ProposedFacet[];
  unassigned: string[];
}

interface DedupeLLMResponse {
  merges: ProposedMerge[];
  unmerged: string[];
}

async function loadPrompt(name: 'facet-cluster' | 'entity-dedupe'): Promise<string> {
  const p = path.join(__dirname, '..', 'ai', 'prompts', `${name}.md`);
  return fs.promises.readFile(p, 'utf-8');
}

/**
 * POST /api/facets/suggest — propose facets for unassigned entities.
 *
 * Pipeline:
 *   1. Pull anchors (facets with `decided = true` ... but we have no decided
 *      flag on facets; use facets with >= 1 entity as anchors).
 *   2. Pull unassigned entities from v_unassigned_entities.
 *   3. Heuristic cluster (host + name token overlap).
 *   4. If ANTHROPIC_API_KEY is set: send to LLM to refine names + assign
 *      channels + split/merge. Else: return the heuristic clusters with
 *      placeholder names so the button still does something useful.
 */
router.post('/suggest', async (_req, res) => {
  try {
    const anchorsRes = await query(
      `SELECT f.id, f.name, f.email, f.channels
       FROM facets f
       WHERE EXISTS (SELECT 1 FROM entities e WHERE e.facet_id = f.id)
       ORDER BY f.name`
    );
    const anchors: AnchorFacet[] = anchorsRes.rows.map(r => ({
      id: r.id,
      name: r.name,
      email: r.email,
      channels: r.channels ?? {},
    }));

    const entsRes = await query(
      `SELECT id, name, kind, primary_host AS "primaryHost", item_count AS "itemCount",
              wikidata_qid AS "wikidataQid"
       FROM v_unassigned_entities`
    );
    const entities: Entity[] = entsRes.rows.map(r => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      primaryHost: r.primaryHost,
      itemCount: Number(r.itemCount),
      wikidataQid: r.wikidataQid || null,
    }));

    if (entities.length === 0) {
      const empty: SuggestResponse = { facets: [], unassigned: [], source: 'heuristic', anchors, dedupe: [] };
      return res.json(empty);
    }

    // Dedupe is independent of anchors — cross-source merging of the same
    // external thing is useful even before the user has any facets. We can
    // always run it, and we run it FIRST so the LLM has fewer entities to
    // assign to facets in the next step.
    const dedupeInput = await buildDedupeInput(entities);

    // No anchors = no meaningful suggestions. The user has to name at least
    // one facet and assign an entity to it before the suggest loop has
    // anything to refine against — otherwise we'd just hand back the
    // default host-based heuristic groups (Bsky/Github) and the user is
    // back to the same wall they were at the start.
    if (anchors.length === 0) {
      const dedupe = [
        ...wikidataMergesFor(dedupeInput.wikidataGroups),
        ...(await runDedupeLLM(dedupeInput)),
      ];
      const empty: SuggestResponse = {
        facets: [],
        unassigned: entities.map(e => e.id),
        source: 'heuristic',
        anchors,
        dedupe,
      };
      return res.json(empty);
    }

    const groups = heuristicCluster(entities);
    const dedupeFromHere = [
      ...wikidataMergesFor(dedupeInput.wikidataGroups),
      ...(await runDedupeLLM(dedupeInput)),
    ];

    // Build the user content sent to the LLM.
    const llmInput = {
      anchors: anchors.map(a => ({ id: a.id, name: a.name, email: a.email, channels: a.channels })),
      groups: groups.map((g, i) => ({
        groupId: `g${i}`,
        entities: g.map(e => ({ id: e.id, name: e.name, kind: e.kind, host: e.primaryHost })),
      })),
      knownChannels: knownChannels(),
    };

    const systemPrompt = await loadPrompt('facet-cluster');
    const llm = await callLLM(systemPrompt, JSON.stringify(llmInput));

    let facets: ProposedFacet[] = [];
    let unassigned: string[] = [];
    let source: 'llm' | 'heuristic' = 'heuristic';

    if (llm) {
      const parsed = extractJson<ClusterLLMResponse>(llm.text);
      if (parsed && Array.isArray(parsed.facets)) {
        facets = parsed.facets;
        unassigned = parsed.unassigned ?? [];
        source = 'llm';
      }
    }

    // ponytail: no heuristic fallback. The host-based default (Bsky, Github,
    // …) isn't what the user wants — they want every cluster to be either
    // an LLM refinement against the anchors they named, or something they
    // built by hand. Without ANTHROPIC_API_KEY the suggest pass returns
    // empty and the UI prompts for the key.

    const out: SuggestResponse = { facets, unassigned, source, anchors, dedupe: dedupeFromHere };
    res.json(out);
  } catch (error) {
    console.error('[facets] suggest failed:', error);
    res.status(500).json({ error: 'Failed to suggest facets' });
  }
});

// POST /api/facets — create a facet from a suggestion (or scratch)
const createFacetSchema = z.object({
  name: z.string().min(1).max(255),
  email: z.string().email().optional().nullable(),
  channels: z.record(z.enum(['needed', 'unnecessary'])).default({}),
  apps: z.array(z.string()).default([]),
  entityIds: z.array(z.string().uuid()).optional().default([]),
});

router.post('/', async (req, res) => {
  try {
    const input = createFacetSchema.parse(req.body);

    // Insert facet + bind entities in a single transaction.
    await query('BEGIN');
    try {
      const facetRes = await query(
        `INSERT INTO facets (name, email, channels, apps)
         VALUES ($1, $2, $3::jsonb, $4::jsonb)
         RETURNING *`,
        [input.name, input.email ?? null, JSON.stringify(input.channels), JSON.stringify(input.apps)]
      );
      const facet = facetRes.rows[0];

      // Return shape mirrors GET / (with entityCount) so the client doesn't
      // need a follow-up read to render the sidebar badge.
      const created = {
        ...facet,
        entityCount: input.entityIds.length,
      };

      if (input.entityIds.length > 0) {
        await query(
          `UPDATE entities SET facet_id = $1, decided = true, updated_at = NOW()
           WHERE id = ANY($2::uuid[])`,
          [facet.id, input.entityIds]
        );
      }

      await query('COMMIT');
      res.status(201).json(created);
    } catch (e) {
      await query('ROLLBACK');
      throw e;
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation error', details: error.errors });
    }
    console.error('[facets] create failed:', error);
    res.status(500).json({ error: 'Failed to create facet' });
  }
});

// ── Dedupe helpers ──────────────────────────────────────────────────────
// Same-thing-across-platforms merging. Pulled out of the suggest handler
// so the no-anchors path can also return dedupe proposals (merging is
// useful even before the user has any facets).

interface DedupeEntity {
  id: string;
  name: string;
  kind: string;
  host: string | null;
  sampleUrls: string[];
}
interface DedupeInput {
  groups: Array<{ groupId: string; entities: DedupeEntity[] }>;
  ungrouped: DedupeEntity[];
  wikidataGroups: Entity[][];
}

async function buildDedupeInput(entities: Entity[]): Promise<DedupeInput> {
  if (entities.length === 0) return { groups: [], ungrouped: [], wikidataGroups: [] };

  // ── Wikidata must-merge (pre-pass) ────────────────────────────────────
  // Entities sharing the same non-empty wikidata_qid are unconditionally
  // the same external thing — the resolve script writes QIDs only when an
  // external-id claim or name search found a confident match. We force-
  // merge them here so they don't see the LLM confirm pass; returning them
  // as a single group is the cheapest correct answer.
  //
  // ponytail: entities.wikidata_qid = '' is the empty-after-attempted
  // sentinel (resolveEntity marks attempts that returned nothing). They
  // are distinct from NULL (not yet attempted) and are treated as "no
  // signal" — fall through to the heuristic. Once the user populates the
  // column with --refresh, these become candidates again.
  const wikidataBuckets = new Map<string, Entity[]>();
  for (const e of entities) {
    const q = e.wikidataQid;
    if (!q) continue;
    const list = wikidataBuckets.get(q) ?? [];
    list.push(e);
    wikidataBuckets.set(q, list);
  }
  const wikidataGroups: Entity[][] = [];
  for (const list of wikidataBuckets.values()) {
    if (list.length < 2) continue; // single-entity QID hit is not a merge candidate
    wikidataGroups.push(list);
  }
  const qidCovered = new Set<string>();
  for (const g of wikidataGroups) for (const e of g) qidCovered.add(e.id);

  // ── Wikidata never-merge (blocklist) ──────────────────────────────────
  // Entities with different non-null QIDs are guaranteed different. Strip
  // them from the LLM input — preMerge's union-find happily ignores
  // blacklisted pairs, but the same protection at the input layer saves
  // sending them through prompt construction at all.
  // (No hard guarantee in preMerge; the cluster of QID'd entities is
  // already removed above, so the remainder only has entities with no QID
  // at all — never-merge is implicitly satisfied.)

  // Heuristic pre-merge: embeddings (cosine threshold union-find) when an
  // OpenAI-compatible key is set, otherwise the token-overlap fallback.
  // We exclude QID-resolved entities so they're not double-grouped.
  const heuristicInput = entities.filter(e => !qidCovered.has(e.id));
  const groups = await preMerge(heuristicInput, openAICompatProvider());
  const groupedIds = new Set(groups.flat().map(e => e.id));
  const ungrouped = heuristicInput.filter(e => !groupedIds.has(e.id));

  // Sample URLs per entity (up to 3) so the LLM has ground truth. One query
  // over the items table; we only fetch URL strings, no metadata.
  const allIds = [...groupedIds, ...ungrouped.map(e => e.id)];
  if (allIds.length === 0) return { groups: [], ungrouped: [], wikidataGroups: [] };
  const urlsRes = await query<{ entity_id: string; url: string }>(
    `SELECT entity_id, url FROM items
     WHERE entity_id = ANY($1::uuid[])
     ORDER BY entity_id, created_at
     LIMIT $2`,
    [allIds, allIds.length * 3]
  );
  const urlsByEntity = new Map<string, string[]>();
  for (const r of urlsRes.rows) {
    const list = urlsByEntity.get(r.entity_id) ?? [];
    if (list.length < 3) list.push(r.url);
    urlsByEntity.set(r.entity_id, list);
  }

  const toDedupe = (e: Entity): DedupeEntity => ({
    id: e.id,
    name: e.name,
    kind: e.kind,
    host: e.primaryHost ?? null,
    sampleUrls: urlsByEntity.get(e.id) ?? [],
  });

  return {
    groups: groups.map((g, i) => ({
      groupId: `d${i}`,
      entities: g.map(toDedupe),
    })),
    ungrouped: ungrouped.map(toDedupe),
    wikidataGroups,
  };
}

/** Pick the keep-row for a Wikidata must-merge group: prefer the row with
 *  the most items, breaking ties on alphabetic name. Stable + easy to
 *  reason about; the merge endpoint re-points items + deletes the rest. */
function pickKeep(group: Entity[]): Entity {
  return [...group].sort((a, b) => {
    const ai = a.itemCount ?? 0;
    const bi = b.itemCount ?? 0;
    if (bi !== ai) return bi - ai;
    return a.name.localeCompare(b.name);
  })[0];
}

function wikidataMergesFor(groups: Entity[][]): ProposedMerge[] {
  return groups.map((g) => {
    const keep = pickKeep(g);
    const absorbed = g.filter(e => e.id !== keep.id);
    const qid = g.find(e => e.wikidataQid)?.wikidataQid ?? '';
    return {
      keepId: keep.id,
      mergeIds: absorbed.map(e => e.id),
      confidence: 'wikidata',
      rationale: `Wikidata ${qid}`,
    };
  });
}

async function runDedupeLLM(input: DedupeInput): Promise<ProposedMerge[]> {
  if (input.groups.length === 0) return [];
  const prompt = await loadPrompt('entity-dedupe');
  const llm = await callLLM(prompt, JSON.stringify(input));
  if (!llm) return [];
  const parsed = extractJson<DedupeLLMResponse>(llm.text);
  if (!parsed || !Array.isArray(parsed.merges)) return [];
  // ponytail: trust the LLM's ids verbatim. The merge endpoint is a single
  // transaction that fails atomically on a bad id, so we don't need to
  // pre-validate every entry here.
  return parsed.merges.filter(m => m.keepId && Array.isArray(m.mergeIds) && m.mergeIds.length > 0);
}

// ── Merge endpoint ──────────────────────────────────────────────────────
// Apply a dedupe proposal. Items on the absorbed entities get re-pointed
// to the kept one, the absorbed rows are deleted. Transactional so a
// mid-flight failure leaves the DB in its starting state.

const mergeSchema = z.object({
  keepId: z.string().uuid(),
  mergeIds: z.array(z.string().uuid()).min(1),
});

router.post('/merge', async (req, res) => {
  try {
    const input = mergeSchema.parse(req.body);
    if (input.mergeIds.includes(input.keepId)) {
      return res.status(400).json({ error: 'keepId cannot appear in mergeIds' });
    }
    const allIds = [input.keepId, ...input.mergeIds];

    await query('BEGIN');
    try {
      // Confirm all rows exist + are still unassigned (so we don't merge an
      // entity the user has already bound to a facet).
      const guard = await query<{ id: string; facet_id: string | null; name: string; kind: string }>(
        `SELECT id, facet_id, name, kind FROM entities WHERE id = ANY($1::uuid[]) FOR UPDATE`,
        [allIds]
      );
      if (guard.rows.length !== allIds.length) {
        await query('ROLLBACK');
        return res.status(404).json({ error: 'One or more entities not found' });
      }
      const keepRow = guard.rows.find(r => r.id === input.keepId);
      if (!keepRow) {
        await query('ROLLBACK');
        return res.status(404).json({ error: 'Keep entity not found' });
      }
      const blocked = guard.rows.filter(r => r.facet_id !== null).map(r => r.id);
      if (blocked.length > 0) {
        await query('ROLLBACK');
        return res.status(409).json({
          error: 'Cannot merge an entity that is already assigned to a facet',
          facetAssigned: blocked,
        });
      }

      // Re-point items from absorbed entities to the kept one. Items that
      // already point at the kept entity are untouched. ON DELETE SET NULL
      // would orphan them; we set entity_id = keepId first so the DELETE
      // step doesn't break the FK.
      const rePoint = await query(
        `UPDATE items SET entity_id = $1
         WHERE entity_id = ANY($2::uuid[])`,
        [input.keepId, input.mergeIds]
      );

      // Merge metadata from absorbed entities into the kept one. The kept
      // entity's existing metadata wins for shared keys.
      const absorbed = guard.rows.filter(r => r.id !== input.keepId);
      for (const r of absorbed) {
        await query(
          `UPDATE entities
             SET metadata = metadata || $1::jsonb
           WHERE id = $2`,
          [JSON.stringify({ merged_from: r.name, merged_kind: r.kind }), input.keepId]
        );
      }

      // Delete the absorbed rows. The kept entity stays; decided = true
      // marks it as an anchor for future clustering passes.
      const del = await query(
        `DELETE FROM entities WHERE id = ANY($1::uuid[]) RETURNING id`,
        [input.mergeIds]
      );

      await query(
        `UPDATE entities SET decided = true, updated_at = NOW() WHERE id = $1`,
        [input.keepId]
      );

      await query('COMMIT');
      res.json({
        success: true,
        keepId: input.keepId,
        merged: del.rows.map(r => r.id),
        itemsRepointed: rePoint.rowCount ?? 0,
      });
    } catch (e) {
      await query('ROLLBACK');
      throw e;
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation error', details: error.errors });
    }
    console.error('[facets] merge failed:', error);
    res.status(500).json({ error: 'Failed to merge entities' });
  }
});

// GET /api/facets/overlap — pairwise facet overlap matrix. Cell (i, j) =
// count of distinct primaryHost values that entities in facet i AND facet j
// both cover. A non-zero diagonal-free cell is a "these two facets touch
// the same online territory" signal — usually a hint the user split one
// facet too finely. matrix[i][j] = 0 for i === j (no self-overlap).
router.get('/overlap', async (_req, res) => {
  try {
    const facetsRes = await query(
      `SELECT f.id, f.name, COALESCE(c.cnt, 0)::int AS "entityCount"
       FROM facets f
       LEFT JOIN (
         SELECT facet_id, COUNT(*)::int AS cnt
         FROM entities WHERE facet_id IS NOT NULL
         GROUP BY facet_id
       ) c ON c.facet_id = f.id
       ORDER BY f.name`
    );
    const facets = facetsRes.rows;

    // For each facet, the set of hosts its entities cover. `primary_host`
    // only exists on the v_unassigned_entities view (and only for
    // facet_id IS NULL rows) — entities itself has no such column, so it's
    // computed inline here the same way the view does it, for facet-bound
    // entities instead.
    const hostsRes = await query<{ facet_id: string; primary_host: string }>(
      `SELECT e.facet_id, h.host AS primary_host
       FROM entities e
       JOIN LATERAL (
         SELECT split_part(regexp_replace(url, '^https?://(www\\.)?', ''), '/', 1) AS host,
                COUNT(*) AS c
         FROM items
         WHERE entity_id = e.id
         GROUP BY host
         ORDER BY c DESC
         LIMIT 1
       ) h ON true
       WHERE e.facet_id IS NOT NULL AND h.host IS NOT NULL AND h.host <> ''
       ORDER BY e.facet_id, h.host`
    );
    const hostsByFacet = new Map<string, Set<string>>();
    for (const r of hostsRes.rows) {
      const set = hostsByFacet.get(r.facet_id) ?? new Set<string>();
      set.add(r.primary_host);
      hostsByFacet.set(r.facet_id, set);
    }

    const n = facets.length;
    const matrix: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let i = 0; i < n; i++) {
      const a = hostsByFacet.get(facets[i]!.id) ?? new Set();
      for (let j = i + 1; j < n; j++) {
        const b = hostsByFacet.get(facets[j]!.id) ?? new Set();
        // Smallest side first so the inner loop is cheap on real workloads
        // (most facets have <100 hosts).
        const [small, big] = a.size < b.size ? [a, b] : [b, a];
        let shared = 0;
        for (const h of small) if (big.has(h)) shared++;
        matrix[i]![j] = shared;
        matrix[j]![i] = shared;
      }
    }

    res.json({ facets, matrix });
  } catch (error) {
    console.error('[facets] overlap failed:', error);
    res.status(500).json({ error: 'Failed to compute facet overlap' });
  }
});

export default router;