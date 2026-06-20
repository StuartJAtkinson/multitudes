import { Router } from 'express';
import { query } from '../db/index.js';

const router = Router();

interface Category {
  id: string;
  name: string;
  parent_id: string | null;
  path: string;
}

interface Item {
  id: string;
  title: string;
  url: string;
  description: string | null;
  category_id: string | null;
  created_at: Date;
  source_type: string;
}

// GET /api/export/json - Export all items as JSON
router.get('/json', async (req, res) => {
  try {
    const result = await query<Item & { category_path?: string; category_name?: string }>(`
      SELECT i.*, c.path as category_path, c.name as category_name
      FROM items i
      LEFT JOIN categories c ON i.category_id = c.id
      ORDER BY i.created_at DESC
    `);

    const items = result.rows.map((row: Item & { category_path?: string; category_name?: string }) => ({
      id: row.id,
      title: row.title,
      url: row.url,
      description: row.description,
      sourceType: row.source_type,
      category: row.category_path || row.category_name || null,
      createdAt: row.created_at,
    }));
    
    const exportData = {
      exportDate: new Date().toISOString(),
      itemCount: items.length,
      items,
    };
    
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="bookmarks-${new Date().toISOString().split('T')[0]}.json"`);
    res.json(exportData);
  } catch (error) {
    console.error('Error exporting JSON:', error);
    res.status(500).json({ error: 'Failed to export items as JSON' });
  }
});

// GET /api/export/html - Export all items as Netscape HTML Bookmark format
router.get('/html', async (req, res) => {
  try {
    // Fetch all items with their categories
    const itemsResult = await query<Item & { category_path?: string; category_name?: string }>(`
      SELECT i.*, c.path as category_path, c.name as category_name
      FROM items i
      LEFT JOIN categories c ON i.category_id = c.id
      ORDER BY c.path, i.title
    `);
    
    // Fetch all categories to build folder hierarchy
    const categoriesResult = await query('SELECT * FROM categories ORDER BY path');
    const categories = categoriesResult.rows as Category[];
    
    // Group items by category path
    const itemsByCategory = new Map<string, Item[]>();
    
    for (const row of itemsResult.rows) {
      const item: Item & { category_path?: string; category_name?: string } = row;
      const categoryPath = item.category_path || item.category_name || 'Uncategorized';
      
      if (!itemsByCategory.has(categoryPath)) {
        itemsByCategory.set(categoryPath, []);
      }
      itemsByCategory.get(categoryPath)!.push(item);
    }
    
    // Generate Netscape HTML Bookmark format
    const html = generateNetscapeHtml(categories, itemsByCategory);
    
    res.setHeader('Content-Type', 'text/html');
    res.setHeader('Content-Disposition', `attachment; filename="bookmarks-${new Date().toISOString().split('T')[0]}.html"`);
    res.send(html);
  } catch (error) {
    console.error('Error exporting HTML:', error);
    res.status(500).json({ error: 'Failed to export items as HTML bookmarks' });
  }
});

function generateNetscapeHtml(categories: Category[], itemsByCategory: Map<string, Item[]>): string {
  const lines: string[] = [];
  
  // HTML header with DOCTYPE and Netscape bookmark format
  lines.push('<!DOCTYPE NETSCAPE-Bookmark-file-1>');
  lines.push('<!-- This is an automatically generated file.');
  lines.push('     It will be read and overwritten.');
  lines.push('     DO NOT EDIT! -->');
  lines.push('<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">');
  lines.push('<TITLE>Bookmarks</TITLE>');
  lines.push('<H1>Bookmarks</H1>');
  lines.push('<DL><p>');
  
  // Build category tree structure
  const categoryMap = new Map<string, Category>();
  const rootCategories: Category[] = [];
  const childCategories = new Map<string, Category[]>();
  
  for (const cat of categories) {
    categoryMap.set(cat.path, cat);
    const parts = cat.path.split('/');
    if (parts.length === 1) {
      rootCategories.push(cat);
    } else {
      const parentPath = parts.slice(0, -1).join('/');
      if (!childCategories.has(parentPath)) {
        childCategories.set(parentPath, []);
      }
      childCategories.get(parentPath)!.push(cat);
    }
  }
  
  // Add uncategorized items if any
  if (itemsByCategory.has('Uncategorized')) {
    lines.push('    <DT><H3>Uncategorized</H3>');
    lines.push('    <DL><p>');
    const uncategorized = itemsByCategory.get('Uncategorized')!;
    for (const item of uncategorized) {
      lines.push(`        <DT><A HREF="${escapeHtml(item.url)}" ADD_DATE="${Math.floor(item.created_at.getTime() / 1000)}">${escapeHtml(item.title)}</A>`);
      if (item.description) {
        lines.push(`        <DD>${escapeHtml(item.description)}`);
      }
    }
    lines.push('    </DL><p>');
  }
  
  // Render categories in order
  const renderedPaths = new Set<string>();
  
  function renderCategory(path: string, indent: number = 2) {
    if (renderedPaths.has(path)) return;
    renderedPaths.add(path);
    
    const indentStr = ' '.repeat(indent);
    const category = categoryMap.get(path);
    const name = category ? category.name : path.split('/').pop() || path;
    
    lines.push(`${indentStr}<DT><H3>${escapeHtml(name)}</H3>`);
    lines.push(`${indentStr}<DL><p>`);
    
    // Add items in this category
    const items = itemsByCategory.get(path);
    if (items) {
      for (const item of items) {
        lines.push(`${indentStr}    <DT><A HREF="${escapeHtml(item.url)}" ADD_DATE="${Math.floor(item.created_at.getTime() / 1000)}">${escapeHtml(item.title)}</A>`);
        if (item.description) {
          lines.push(`${indentStr}    <DD>${escapeHtml(item.description)}`);
        }
      }
    }
    
    // Render child categories
    const children = childCategories.get(path);
    if (children) {
      for (const child of children) {
        renderCategory(child.path, indent + 4);
      }
    }
    
    lines.push(`${indentStr}</DL><p>`);
  }
  
  // Render root categories
  for (const root of rootCategories) {
    renderCategory(root.path);
  }
  
  // Render remaining categories not in tree (shouldn't happen but safety net)
  for (const path of itemsByCategory.keys()) {
    if (!categoryMap.has(path) && path !== 'Uncategorized') {
      lines.push(`    <DT><H3>${escapeHtml(path)}</H3>`);
      lines.push('    <DL><p>');
      const items = itemsByCategory.get(path)!;
      for (const item of items) {
        lines.push(`        <DT><A HREF="${escapeHtml(item.url)}" ADD_DATE="${Math.floor(item.created_at.getTime() / 1000)}">${escapeHtml(item.title)}</A>`);
        if (item.description) {
          lines.push(`        <DD>${escapeHtml(item.description)}`);
        }
      }
      lines.push('    </DL><p>');
    }
  }
  
  lines.push('</DL><p>');
  
  return lines.join('\n');
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export default router;
