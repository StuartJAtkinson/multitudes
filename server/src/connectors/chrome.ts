import { query } from '../db/index.js';

interface ChromeBookmarkNode {
  name: string;
  type: 'folder' | 'url';
  url?: string;
  date_added?: string;
  children?: ChromeBookmarkNode[];
}

interface ChromeBookmarkRoots {
  bookmark_bar?: ChromeBookmarkNode;
  synced?: ChromeBookmarkNode;
  other?: ChromeBookmarkNode;
}

interface ChromeBookmarkFile {
  roots: ChromeBookmarkRoots;
  version: number;
}

// Recursively traverse folders and build category paths
async function processFolder(
  node: ChromeBookmarkNode,
  categoryPath: string,
  parentId: string | null
): Promise<void> {
  if (node.type === 'folder' && node.children) {
    // Create category for this folder
    const fullPath = categoryPath ? `${categoryPath}/${node.name}` : node.name;
    
    const categoryResult = await query(
      `INSERT INTO categories (name, parent_id, path)
       VALUES ($1, $2, $3)
       ON CONFLICT (path) DO UPDATE SET
         name = EXCLUDED.name,
         updated_at = NOW()
       RETURNING id`,
      [node.name, parentId, fullPath]
    );
    
    const categoryId = categoryResult.rows[0].id;
    
    // Process children
    for (const child of node.children) {
      await processFolder(child, fullPath, categoryId);
    }
  } else if (node.type === 'url' && node.url) {
    // It's a bookmark - get category ID
    let categoryId: string | null = null;
    if (categoryPath) {
      const catResult = await query(
        'SELECT id FROM categories WHERE path = $1',
        [categoryPath]
      );
      if (catResult.rows.length > 0) {
        categoryId = catResult.rows[0].id;
      }
    }
    
    // Import the bookmark
    await query(
      `INSERT INTO items (title, url, source_type, source_id, metadata, category_id, kind)
       VALUES ($1, $2, $3, $4, $5, $6, 'consumable')
       ON CONFLICT (source_type, source_id) DO UPDATE SET
         title = EXCLUDED.title,
         url = EXCLUDED.url,
         category_id = COALESCE(EXCLUDED.category_id, items.category_id),
         kind = EXCLUDED.kind,
         updated_at = NOW()
       RETURNING id`,
      [
        node.name,
        node.url,
        'chrome_bookmark',
        node.url, // Use URL as source_id since Chrome doesn't have stable IDs
        JSON.stringify({
          date_added: node.date_added,
        }),
        categoryId,
      ]
    );
  }
}

export async function importBookmarks(bookmarks: ChromeBookmarkFile): Promise<number> {
  let imported = 0;
  
  const roots = bookmarks.roots;
  
  // Process each root folder
  for (const root of [roots.bookmark_bar, roots.other, roots.synced]) {
    if (!root || !root.children) continue;
    
    for (const node of root.children) {
      await processFolder(node, '', null);
      imported++;
    }
  }
  
  return imported;
}

// Parse and validate the incoming JSON
export function parseBookmarksFile(content: string): ChromeBookmarkFile {
  const parsed = JSON.parse(content);
  
  if (!parsed.roots) {
    throw new Error('Invalid bookmark file: missing roots');
  }
  
  return parsed as ChromeBookmarkFile;
}
