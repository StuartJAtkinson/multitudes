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

// ── Per-facet identity-aware export ────────────────────────────────────────
//
// The /json and /html routes above are the Phase-1 export: dump everything
// in category order. They've been retired as the primary artifact; the new
// paths below produce a *provisioning dossier* per facet — identity +
// channels/apps checklist + per-entity items, in machine-readable JSON
// and a printable HTML checklist.
//
// GET /api/export/facets — list all facets (id + name only, for the picker)
// GET /api/export/facets/:id/facet.json — one facet as a dossier (machine-readable)
// GET /api/export/facets/:id/facet.html — one facet as a printable checklist

router.get('/facets', async (_req, res) => {
  try {
    const r = await query<{ id: string; name: string; email: string | null; entity_count: number }>(
      `SELECT f.id, f.name, f.email, COALESCE(c.cnt, 0) AS entity_count
       FROM facets f
       LEFT JOIN (
         SELECT facet_id, COUNT(*)::int AS cnt FROM entities WHERE facet_id IS NOT NULL GROUP BY facet_id
       ) c ON c.facet_id = f.id
       ORDER BY f.name`
    );
    res.json({ facets: r.rows.map(row => ({
      id: row.id,
      name: row.name,
      email: row.email,
      entityCount: row.entity_count,
    })) });
  } catch (error) {
    console.error('Error listing facets for export:', error);
    res.status(500).json({ error: 'Failed to list facets' });
  }
});

// Build the per-facet dossier once; share it between JSON and HTML routes.
async function buildFacetDossier(facetId: string): Promise<Dossier | null> {
  const facetRes = await query<{ id: string; name: string; email: string | null; channels: Record<string, 'needed' | 'unnecessary'>; apps: string[] }>(
    `SELECT id, name, email, channels, apps FROM facets WHERE id = $1`,
    [facetId]
  );
  if (facetRes.rows.length === 0) return null;
  const facet = facetRes.rows[0];

  const entitiesRes = await query<{ id: string; name: string; kind: string; metadata: Record<string, unknown> }>(
    `SELECT id, name, kind, metadata FROM entities WHERE facet_id = $1 ORDER BY name`,
    [facetId]
  );

  // Items grouped by entity; one query is cheaper than N+1.
  const itemsRes = await query<{
    entity_id: string;
    title: string;
    url: string;
    description: string | null;
    source_type: string;
    kind: 'following' | 'consumable';
    created_at: Date;
  }>(
    `SELECT entity_id, title, url, description, source_type, kind, created_at
     FROM items
     WHERE entity_id = ANY($1::uuid[])
     ORDER BY entity_id, source_type, title`,
    [entitiesRes.rows.map(e => e.id)]
  );

  // ponytail: group the flat item list by entity_id rather than running N
  // sub-queries. The entity table is small (entities per facet, not items).
  const itemsByEntity = new Map<string, typeof itemsRes.rows>();
  for (const it of itemsRes.rows) {
    const list = itemsByEntity.get(it.entity_id) ?? [];
    list.push(it);
    itemsByEntity.set(it.entity_id, list);
  }

  const needed: string[] = [];
  const unnecessary: string[] = [];
  for (const [ch, state] of Object.entries(facet.channels ?? {})) {
    if (state === 'needed') needed.push(ch);
    else if (state === 'unnecessary') unnecessary.push(ch);
  }
  needed.sort();
  unnecessary.sort();

  const entities = entitiesRes.rows.map(e => ({
    id: e.id,
    name: e.name,
    kind: e.kind,
    items: (itemsByEntity.get(e.id) ?? []).map(i => ({
      title: i.title,
      url: i.url,
      description: i.description,
      sourceType: i.source_type,
      kind: i.kind,
      createdAt: i.created_at,
    })),
  }));

  return {
    exportVersion: 1,
    exportDate: new Date().toISOString(),
    facet: {
      id: facet.id,
      name: facet.name,
      email: facet.email,
    },
    // The actionable slice. "provision: email, then for each platform in
    // channels.needed register the facet's account."
    provisioning: {
      channelsNeeded: needed,
      channelsUnnecessary: unnecessary,
      apps: [...(facet.apps ?? [])].sort(),
    },
    entities,
  };
}

interface Dossier {
  exportVersion: number;
  exportDate: string;
  facet: { id: string; name: string; email: string | null };
  provisioning: {
    channelsNeeded: string[];
    channelsUnnecessary: string[];
    apps: string[];
  };
  entities: Array<{
    id: string;
    name: string;
    kind: string;
    items: Array<{
      title: string;
      url: string;
      description: string | null;
      sourceType: string;
      kind: 'following' | 'consumable';
      createdAt: Date;
    }>;
  }>;
}

router.get('/facets/:id/facet.json', async (req, res) => {
  try {
    const dossier = await buildFacetDossier(req.params.id);
    if (!dossier) return res.status(404).json({ error: 'Facet not found' });
    const nameSlug = dossier.facet.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'facet';
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="facet-${nameSlug}-${new Date().toISOString().split('T')[0]}.json"`);
    res.json(dossier);
  } catch (error) {
    console.error('Error exporting facet JSON:', error);
    res.status(500).json({ error: 'Failed to export facet' });
  }
});

router.get('/facets/:id/facet.html', async (req, res) => {
  try {
    const dossier = await buildFacetDossier(req.params.id);
    if (!dossier) return res.status(404).send('<h1>Facet not found</h1>');
    const html = renderFacetHtml(dossier);
    const nameSlug = dossier.facet.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'facet';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="facet-${nameSlug}-${new Date().toISOString().split('T')[0]}.html"`);
    res.send(html);
  } catch (error) {
    console.error('Error exporting facet HTML:', error);
    res.status(500).send('<h1>Failed to export facet</h1>');
  }
});

function renderFacetHtml(d: Dossier): string {
  const lines: string[] = [];
  lines.push('<!DOCTYPE html>');
  lines.push('<html lang="en"><head>');
  lines.push('<meta charset="utf-8">');
  lines.push(`<title>Facet: ${escapeHtml(d.facet.name)}</title>`);
  lines.push('<style>');
  lines.push('body{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,system-ui,sans-serif;color:#1a1a1a;max-width:920px;margin:24px auto;padding:0 16px;line-height:1.5}');
  lines.push('h1{font-family:Georgia,serif;font-weight:400;font-size:1.8rem;margin:0 0 4px}');
  lines.push('h2{font-family:Georgia,serif;font-weight:400;font-size:1.2rem;margin:24px 0 8px;border-bottom:1px solid #e5e5e5;padding-bottom:4px}');
  lines.push('.meta{color:#6c757d;font-size:0.875rem;margin-bottom:16px}');
  lines.push('.checklist{display:grid;grid-template-columns:120px 1fr;gap:6px 16px;font-size:0.875rem}');
  lines.push('.checklist .empty{color:#94a3b8;font-style:italic}');
  lines.push('.check{font-family:ui-monospace,SFMono-Regular,monospace}');
  lines.push('table{width:100%;border-collapse:collapse;margin:8px 0;font-size:0.875rem}');
  lines.push('th,td{border-bottom:1px solid #f1f3f5;padding:6px 10px;text-align:left}');
  lines.push('th{background:#f8f9fa;font-size:0.75rem;text-transform:uppercase;letter-spacing:0.04em;color:#6c757d}');
  lines.push('td.url{font-family:ui-monospace,SFMono-Regular,monospace;font-size:0.8125rem;color:#2563eb}');
  lines.push('td.url a{color:inherit;text-decoration:none}');
  lines.push('.kind-pill{display:inline-block;font-size:0.6875rem;padding:2px 8px;border-radius:10px;background:#e9ecef;color:#495057;text-transform:uppercase;letter-spacing:0.04em}');
  lines.push('.entity{margin-bottom:18px;border:1px solid #e9ecef;border-radius:6px;overflow:hidden}');
  lines.push('.entity h3{margin:0;padding:10px 14px;background:#f8f9fa;font-family:Georgia,serif;font-weight:400;font-size:1rem;border-bottom:1px solid #e9ecef}');
  lines.push('</style></head><body>');

  lines.push(`<h1>${escapeHtml(d.facet.name)}</h1>`);
  lines.push(`<div class="meta">Provisioning dossier · exported ${escapeHtml(d.exportDate)} · ${d.entities.length} entit${d.entities.length === 1 ? 'y' : 'ies'}</div>`);

  lines.push('<h2>Identity</h2>');
  lines.push(`<div class="checklist"><div class="check">email</div><div>${escapeHtml(d.facet.email ?? '— not set —')}</div></div>`);

  lines.push('<h2>Channels to register</h2>');
  if (d.provisioning.channelsNeeded.length === 0) {
    lines.push('<div class="empty">No platforms flagged as needed.</div>');
  } else {
    lines.push('<div class="checklist">');
    for (const ch of d.provisioning.channelsNeeded) {
      lines.push(`<div class="check">☐</div><div>${escapeHtml(ch)}</div>`);
    }
    lines.push('</div>');
  }

  lines.push('<h2>Channels NOT needed</h2>');
  if (d.provisioning.channelsUnnecessary.length === 0) {
    lines.push('<div class="empty">No platforms explicitly skipped.</div>');
  } else {
    lines.push('<div class="checklist">');
    for (const ch of d.provisioning.channelsUnnecessary) {
      lines.push(`<div class="check">✗</div><div>${escapeHtml(ch)}</div>`);
    }
    lines.push('</div>');
  }

  if (d.provisioning.apps.length > 0) {
    lines.push('<h2>Apps</h2>');
    lines.push('<div class="checklist">');
    for (const app of d.provisioning.apps) {
      lines.push(`<div class="check">☐ install</div><div>${escapeHtml(app)}</div>`);
    }
    lines.push('</div>');
  }

  lines.push('<h2>Entities</h2>');
  for (const e of d.entities) {
    lines.push(`<section class="entity"><h3>${escapeHtml(e.name)} <span class="kind-pill">${escapeHtml(e.kind)}</span></h3>`);
    if (e.items.length === 0) {
      lines.push('<div style="padding:10px 14px;color:#94a3b8;font-style:italic">No items imported yet.</div></div>');
      continue;
    }
    lines.push('<table><thead><tr><th>Type</th><th>Kind</th><th>Title</th><th>URL</th></tr></thead><tbody>');
    for (const it of e.items) {
      lines.push('<tr>');
      lines.push(`<td>${escapeHtml(it.sourceType)}</td>`);
      lines.push(`<td><span class="kind-pill">${escapeHtml(it.kind)}</span></td>`);
      lines.push(`<td>${escapeHtml(it.title)}</td>`);
      lines.push(`<td class="url"><a href="${escapeHtml(it.url)}">${escapeHtml(it.url)}</a></td>`);
      lines.push('</tr>');
    }
    lines.push('</tbody></table></section>');
  }

  lines.push('</body></html>');
  return lines.join('\n');
}

export default router;
