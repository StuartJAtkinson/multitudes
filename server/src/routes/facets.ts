import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import { heuristicCluster, knownChannels, type Entity, type ProposedFacet } from '../ai/cluster.js';
import { callClaude, extractJson } from '../ai/llm.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const router = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// GET /api/facets — list all facets
router.get('/', async (_req, res) => {
  try {
    const result = await query('SELECT * FROM facets ORDER BY name');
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

interface SuggestResponse {
  facets: ProposedFacet[];
  unassigned: string[];
  source: 'llm' | 'heuristic';
  anchors: AnchorFacet[];
}

interface ClusterLLMResponse {
  facets: ProposedFacet[];
  unassigned: string[];
}

async function loadPrompt(): Promise<string> {
  const p = path.join(__dirname, '..', 'ai', 'prompts', 'facet-cluster.md');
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
      `SELECT id, name, kind, primary_host AS "primaryHost", item_count AS "itemCount"
       FROM v_unassigned_entities`
    );
    const entities: Entity[] = entsRes.rows.map(r => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      primaryHost: r.primaryHost,
      itemCount: Number(r.itemCount),
    }));

    if (entities.length === 0) {
      const empty: SuggestResponse = { facets: [], unassigned: [], source: 'heuristic', anchors };
      return res.json(empty);
    }

    const groups = heuristicCluster(entities);

    // Build the user content sent to the LLM.
    const llmInput = {
      anchors: anchors.map(a => ({ id: a.id, name: a.name, email: a.email, channels: a.channels })),
      groups: groups.map((g, i) => ({
        groupId: `g${i}`,
        entities: g.map(e => ({ id: e.id, name: e.name, kind: e.kind, host: e.primaryHost })),
      })),
      knownChannels: knownChannels(),
    };

    const systemPrompt = await loadPrompt();
    const llm = await callClaude(systemPrompt, JSON.stringify(llmInput));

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

    if (source === 'heuristic') {
      // Fall back: turn each heuristic group into a proposed facet with a
      // placeholder name derived from the top host or most-common token.
      const seen = new Set<string>();
      facets = groups.map(g => {
        const host = g.find(e => e.primaryHost)?.primaryHost;
        const topName = g[0]?.name ?? 'Cluster';
        const name = host
          ? host.replace(/^www\./, '').split('.')[0]
          : topName.split(' ').slice(0, 2).join(' ');
        for (const e of g) seen.add(e.id);
        return {
          name: name.charAt(0).toUpperCase() + name.slice(1),
          entityIds: g.map(e => e.id),
          channels: {},
          rationale: `Heuristic cluster (host: ${host ?? 'mixed'}; ${g.length} entities)`,
        };
      });
      unassigned = entities.filter(e => !seen.has(e.id)).map(e => e.id);
    }

    const out: SuggestResponse = { facets, unassigned, source, anchors };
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

      if (input.entityIds.length > 0) {
        await query(
          `UPDATE entities SET facet_id = $1, decided = true, updated_at = NOW()
           WHERE id = ANY($2::uuid[])`,
          [facet.id, input.entityIds]
        );
      }

      await query('COMMIT');
      res.status(201).json(facet);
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

export default router;