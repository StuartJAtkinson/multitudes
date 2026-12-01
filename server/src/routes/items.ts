import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import type { CreateItemInput } from '../models/Item.js';

const router = Router();

const createItemSchema = z.object({
  title: z.string().min(1).max(512),
  url: z.string().url(),
  sourceType: z.enum(['chrome_bookmark', 'github_star', 'bluesky_follow', 'youtube_subscription', 'facebook_like', 'manual']),
  sourceId: z.string().optional(),
  description: z.string().optional(),
  metadata: z.record(z.unknown()).optional(),
  categoryId: z.string().uuid().optional(),
});

// GET /api/items - List all items
//
// Date filtering (added 2026-10-10): `date` picks which clock to filter on
//   effective (default) — COALESCE(related_at, published_at, first_seen_at)
//   related   — when you engaged with it (the date a facet's history tells)
//   published — when the thing itself happened
//   seen      — when we first observed it
// `from` / `to` are ISO timestamps, inclusive on both ends.
router.get('/', async (req, res) => {
  try {
    const { sourceType, categoryId, kind, limit = 10000, offset = 0, from, to, date = 'effective' } = req.query;

    let sql = 'SELECT * FROM items WHERE 1=1';
    const params: unknown[] = [];

    if (sourceType) {
      params.push(sourceType);
      sql += ` AND source_type = $${params.length}`;
    }

    if (categoryId) {
      params.push(categoryId);
      sql += ` AND category_id = $${params.length}`;
    }

    if (kind) {
      params.push(kind);
      sql += ` AND kind = $${params.length}`;
    }

    const clock =
      date === 'related' ? 'related_at'
      : date === 'published' ? 'published_at'
      : date === 'seen' ? 'first_seen_at'
      : 'COALESCE(related_at, published_at, first_seen_at)';

    if (typeof from === 'string' && from) {
      params.push(from);
      sql += ` AND ${clock} >= $${params.length}`;
    }
    if (typeof to === 'string' && to) {
      params.push(to);
      sql += ` AND ${clock} <= $${params.length}`;
    }

    params.push(Number(limit), Number(offset));
    sql += ` ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`;

    const result = await query(sql, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching items:', error);
    res.status(500).json({ error: 'Failed to fetch items' });
  }
});

// GET /api/items/:id - Get single item
router.get('/:id', async (req, res) => {
  try {
    const result = await query('SELECT * FROM items WHERE id = $1', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error fetching item:', error);
    res.status(500).json({ error: 'Failed to fetch item' });
  }
});

// POST /api/items - Create new item
router.post('/', async (req, res) => {
  try {
    const input = createItemSchema.parse(req.body);
    
    const result = await query(
      `INSERT INTO items (title, url, source_type, source_id, description, metadata, category_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (source_type, source_id) DO UPDATE SET
         title = EXCLUDED.title,
         url = EXCLUDED.url,
         description = EXCLUDED.description,
         metadata = EXCLUDED.metadata,
         updated_at = NOW()
       RETURNING *`,
      [
        input.title,
        input.url,
        input.sourceType,
        input.sourceId || null,
        input.description || null,
        JSON.stringify(input.metadata || {}),
        input.categoryId || null,
      ]
    );
    
    res.status(201).json(result.rows[0]);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation error', details: error.errors });
    }
    console.error('Error creating item:', error);
    res.status(500).json({ error: 'Failed to create item' });
  }
});

// DELETE /api/items/:id - Delete item
router.delete('/:id', async (req, res) => {
  try {
    const result = await query('DELETE FROM items WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting item:', error);
    res.status(500).json({ error: 'Failed to delete item' });
  }
});

// DELETE /api/items - Clear all items (bulk wipe)
// ponytail: items.entity_id has ON DELETE SET NULL, so entity rows stay but
// lose their item links. Re-import + backfill will repopulate cleanly.
router.delete('/', async (req, res) => {
  try {
    const result = await query('DELETE FROM items RETURNING id');
    res.json({ success: true, deleted: result.rowCount });
  } catch (error) {
    console.error('Error clearing items:', error);
    res.status(500).json({ error: 'Failed to clear items' });
  }
});

// PATCH /api/items/:id - Update item (e.g., move to category)
router.patch('/:id', async (req, res) => {
  try {
    const { categoryId, title, description } = req.body;
    const updates: string[] = [];
    const params: unknown[] = [req.params.id];
    
    if (categoryId !== undefined) {
      params.push(categoryId);
      updates.push(`category_id = $${params.length}`);
    }
    if (title !== undefined) {
      params.push(title);
      updates.push(`title = $${params.length}`);
    }
    if (description !== undefined) {
      params.push(description);
      updates.push(`description = $${params.length}`);
    }
    
    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }
    
    const result = await query(
      `UPDATE items SET ${updates.join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
      params
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Item not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error updating item:', error);
    res.status(500).json({ error: 'Failed to update item' });
  }
});

export default router;
