import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';

const router = Router();

// GET /api/entities — list entities. Filters:
//   ?facetId=<uuid>   — entities bound to that facet
//   ?unassigned=true  — entities with no facet (mirror of v_unassigned_entities)
//   ?limit, ?offset   — pagination (default 10000 / 0)
router.get('/', async (req, res) => {
  try {
    const { facetId, unassigned, limit = 10000, offset = 0 } = req.query;

    let sql: string;
    const params: unknown[] = [];

    if (unassigned === 'true') {
      // Use the live view so we get item_count + primary_host for free.
      sql = `SELECT id, name, kind, primary_host AS "primaryHost",
                    item_count AS "itemCount", decided,
                    wikidata_qid AS "wikidataQid"
             FROM v_unassigned_entities
             ORDER BY item_count DESC, name`;
    } else {
      sql = `SELECT id, name, kind, facet_id AS "facetId", decided, metadata,
                    created_at AS "createdAt", updated_at AS "updatedAt",
                    wikidata_qid AS "wikidataQid"
             FROM entities
             WHERE 1=1`;
      if (facetId) {
        params.push(facetId);
        sql += ` AND facet_id = $${params.length}`;
      }
      params.push(Number(limit), Number(offset));
      sql += ` ORDER BY name LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }

    const result = await query(sql, params);
    res.json(result.rows);
  } catch (error) {
    console.error('[entities] list failed:', error);
    res.status(500).json({ error: 'Failed to list entities' });
  }
});

// GET /api/entities/:id — single entity
router.get('/:id', async (req, res) => {
  try {
    const result = await query(
      `SELECT id, name, kind, facet_id AS "facetId", decided, metadata,
              created_at AS "createdAt", updated_at AS "updatedAt",
              wikidata_qid AS "wikidataQid"
       FROM entities WHERE id = $1`,
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Entity not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('[entities] get failed:', error);
    res.status(500).json({ error: 'Failed to fetch entity' });
  }
});

// PATCH /api/entities/:id — rename. (Other fields stay server-managed.)
const patchEntitySchema = z.object({
  name: z.string().min(1).max(512),
});

router.patch('/:id', async (req, res) => {
  try {
    const input = patchEntitySchema.parse(req.body);
    const result = await query(
      `UPDATE entities SET name = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING id, name, kind, facet_id AS "facetId", decided, metadata,
                 created_at AS "createdAt", updated_at AS "updatedAt"`,
      [input.name, req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Entity not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation error', details: error.errors });
    }
    console.error('[entities] patch failed:', error);
    res.status(500).json({ error: 'Failed to update entity' });
  }
});

export default router;
