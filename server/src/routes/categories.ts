import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';

const router = Router();

const createCategorySchema = z.object({
  name: z.string().min(1).max(255),
  parentId: z.string().uuid().optional(),
});

// Helper to compute path
function computePath(name: string, parentId?: string): string {
  if (!parentId) return name;
  return `${name}`; // Will be updated after parent is fetched
}

// GET /api/categories - List all categories
router.get('/', async (req, res) => {
  try {
    const result = await query('SELECT * FROM categories ORDER BY path');
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching categories:', error);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

// GET /api/categories/:id - Get single category
router.get('/:id', async (req, res) => {
  try {
    const result = await query('SELECT * FROM categories WHERE id = $1', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Category not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error('Error fetching category:', error);
    res.status(500).json({ error: 'Failed to fetch category' });
  }
});

// POST /api/categories - Create new category
router.post('/', async (req, res) => {
  try {
    const input = createCategorySchema.parse(req.body);
    
    // Compute path
    let path = input.name;
    if (input.parentId) {
      const parent = await query('SELECT * FROM categories WHERE id = $1', [input.parentId]);
      if (parent.rows.length === 0) {
        return res.status(400).json({ error: 'Parent category not found' });
      }
      path = `${parent.rows[0].path}/${input.name}`;
    }
    
    const result = await query(
      `INSERT INTO categories (name, parent_id, path)
       VALUES ($1, $2, $3)
       ON CONFLICT (path) DO UPDATE SET
         name = EXCLUDED.name,
         parent_id = EXCLUDED.parent_id,
         updated_at = NOW()
       RETURNING *`,
      [input.name, input.parentId || null, path]
    );
    
    res.status(201).json(result.rows[0]);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Validation error', details: error.errors });
    }
    console.error('Error creating category:', error);
    res.status(500).json({ error: 'Failed to create category' });
  }
});

// DELETE /api/categories/:id - Delete category
router.delete('/:id', async (req, res) => {
  try {
    // First, move items in this category to null
    await query('UPDATE items SET category_id = NULL WHERE category_id = $1', [req.params.id]);
    
    // Then delete the category
    const result = await query('DELETE FROM categories WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Category not found' });
    }
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting category:', error);
    res.status(500).json({ error: 'Failed to delete category' });
  }
});

export default router;
