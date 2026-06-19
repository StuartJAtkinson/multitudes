import { query } from '../db/index.js';
import fs from 'fs';
import path from 'path';

// Facebook OAuth configuration
const FACEBOOK_CLIENT_ID = process.env.FACEBOOK_CLIENT_ID;
const FACEBOOK_CLIENT_SECRET = process.env.FACEBOOK_CLIENT_SECRET;
const FACEBOOK_REDIRECT_URI = process.env.FACEBOOK_REDIRECT_URI || 'http://localhost:3000/api/import/facebook/callback';

// Facebook Graph API base URL
const FB_GRAPH_BASE = 'https://graph.facebook.com/v18.0';

export interface FacebookPage {
  id: string;
  name: string;
  url: string;
}

export interface FacebookGroup {
  id: string;
  name: string;
  url: string;
}

export interface FacebookImportResult {
  pagesImported: number;
  groupsImported: number;
  method: 'api' | 'export';
}

/**
 * Generate OAuth URL for Facebook Login
 * Uses pages_show_list, groups_show_list, user_likes permissions
 * Note: These permissions require Facebook App Review for non-test users
 */
export function getFacebookAuthUrl(state: string): string {
  if (!FACEBOOK_CLIENT_ID) {
    throw new Error('FACEBOOK_CLIENT_ID not configured');
  }

  const params = new URLSearchParams({
    client_id: FACEBOOK_CLIENT_ID,
    redirect_uri: FACEBOOK_REDIRECT_URI,
    state,
    scope: 'pages_show_list,groups_show_list,user_likes',
    response_type: 'code',
  });

  return `https://www.facebook.com/v18.0/dialog/oauth?${params.toString()}`;
}

/**
 * Exchange authorization code for access token
 */
export async function exchangeFacebookCode(code: string): Promise<{
  accessToken: string;
  expiresAt: number;
}> {
  if (!FACEBOOK_CLIENT_ID || !FACEBOOK_CLIENT_SECRET) {
    throw new Error('Facebook OAuth not configured');
  }

  const params = new URLSearchParams({
    client_id: FACEBOOK_CLIENT_ID,
    client_secret: FACEBOOK_CLIENT_SECRET,
    redirect_uri: FACEBOOK_REDIRECT_URI,
    code,
  });

  const response = await fetch(`${FB_GRAPH_BASE}/oauth/access_token?${params}`);
  
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to exchange code: ${error}`);
  }

  const data = await response.json() as { access_token?: string; error?: any };

  if (!data.access_token) {
    throw new Error('No access token returned');
  }

  // Long-lived tokens expire in ~60 days
  return {
    accessToken: data.access_token,
    expiresAt: Date.now() + (60 * 24 * 60 * 60 * 1000), // 60 days
  };
}

/**
 * Import Facebook pages and groups via Graph API
 * Note: This will likely fail with permission errors for non-reviewed apps
 */
export async function importFacebook(accessToken: string): Promise<FacebookImportResult> {
  console.log('[Facebook] Starting API import with access token...');
  
  let pagesImported = 0;
  let groupsImported = 0;

  // Try to fetch liked pages
  try {
    console.log('[Facebook] Attempting to fetch liked pages...');
    const pagesResponse = await fetch(
      `${FB_GRAPH_BASE}/me/likes?fields=id,name&access_token=${accessToken}&limit=100`
    );

    if (!pagesResponse.ok) {
      const errorText = await pagesResponse.text();
      console.error('[Facebook] Pages API error:', errorText);
      
      // Check for permission-related errors
      if (pagesResponse.status === 403 || pagesResponse.status === 400) {
        const errorData = JSON.parse(errorText);
        if (errorData.error?.code === 190 || errorData.error?.message?.includes('permission')) {
          throw new Error(
            'FALLBACK: Facebook API permissions not granted. ' +
            'The "pages_show_list" and "user_likes" permissions require Facebook App Review. ' +
            'Please use the export upload option instead.'
          );
        }
      }
      throw new Error(`Pages API error: ${pagesResponse.status}`);
    }

    const pagesData = await pagesResponse.json() as { data?: Array<{ id: string; name: string }> };

    for (const page of pagesData.data || []) {
      try {
        await query(
          `INSERT INTO items (title, url, source_type, source_id, metadata)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (source_type, source_id) DO UPDATE SET
             title = EXCLUDED.title,
             url = EXCLUDED.url,
             metadata = EXCLUDED.metadata,
             updated_at = NOW()
           RETURNING id`,
          [
            page.name,
            `https://www.facebook.com/${page.id}`,
            'facebook_page',
            page.id,
            JSON.stringify({ facebookId: page.id }),
          ]
        );
        pagesImported++;
      } catch (dbError) {
        console.error(`[Facebook] Error saving page ${page.name}:`, dbError);
      }
    }

    console.log(`[Facebook] Imported ${pagesImported} pages via API`);
  } catch (error: any) {
    // Check if this is a permission error that should trigger fallback
    if (error.message?.includes('FALLBACK:')) {
      console.log('[Facebook] API permission error - will fallback to export');
      throw error;
    }
    console.error('[Facebook] Error fetching pages:', error);
  }

  // Try to fetch groups
  try {
    console.log('[Facebook] Attempting to fetch groups...');
    const groupsResponse = await fetch(
      `${FB_GRAPH_BASE}/me/groups?fields=id,name&access_token=${accessToken}&limit=100`
    );

    if (!groupsResponse.ok) {
      const errorText = await groupsResponse.text();
      console.error('[Facebook] Groups API error:', errorText);
      
      if (groupsResponse.status === 403 || groupsResponse.status === 400) {
        const errorData = JSON.parse(errorText);
        if (errorData.error?.code === 190 || errorData.error?.message?.includes('permission')) {
          throw new Error(
            'FALLBACK: Facebook API permissions not granted. ' +
            'The "groups_show_list" permission requires Facebook App Review. ' +
            'Please use the export upload option instead.'
          );
        }
      }
      throw new Error(`Groups API error: ${groupsResponse.status}`);
    }

    const groupsData = await groupsResponse.json() as { data?: Array<{ id: string; name: string }> };

    for (const group of groupsData.data || []) {
      try {
        await query(
          `INSERT INTO items (title, url, source_type, source_id, metadata)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (source_type, source_id) DO UPDATE SET
             title = EXCLUDED.title,
             url = EXCLUDED.url,
             metadata = EXCLUDED.metadata,
             updated_at = NOW()
           RETURNING id`,
          [
            group.name,
            `https://www.facebook.com/groups/${group.id}`,
            'facebook_group',
            group.id,
            JSON.stringify({ facebookId: group.id }),
          ]
        );
        groupsImported++;
      } catch (dbError) {
        console.error(`[Facebook] Error saving group ${group.name}:`, dbError);
      }
    }

    console.log(`[Facebook] Imported ${groupsImported} groups via API`);
  } catch (error: any) {
    if (error.message?.includes('FALLBACK:')) {
      console.log('[Facebook] API permission error - will fallback to export');
      throw error;
    }
    console.error('[Facebook] Error fetching groups:', error);
  }

  return {
    pagesImported,
    groupsImported,
    method: 'api',
  };
}

/**
 * Parse Facebook data export and extract liked pages and groups
 * Handles Facebook's JSON export format from:
 * - liked_pages/*.json
 * - groups/*.json
 */
export async function importFacebookExport(
  exportPath: string
): Promise<FacebookImportResult> {
  console.log('[Facebook] Starting export import from:', exportPath);
  
  let pagesImported = 0;
  let groupsImported = 0;

  // Check if exportPath is a directory (full archive) or a single file
  const stats = await fs.promises.stat(exportPath);
  const isDirectory = stats.isDirectory();

  if (isDirectory) {
    // Handle full archive directory structure
    
    // Parse liked pages from liked_pages/*.json
    const likedPagesDir = path.join(exportPath, 'liked_pages');
    try {
      const likedPagesFiles = await fs.promises.readdir(likedPagesDir);
      const jsonFiles = likedPagesFiles.filter(f => f.endsWith('.json'));
      
      for (const file of jsonFiles) {
        const filePath = path.join(likedPagesDir, file);
        const content = await fs.promises.readFile(filePath, 'utf-8');
        const pages = JSON.parse(content);
        
        // Handle both array and object formats
        const pageArray = Array.isArray(pages) ? pages : (pages.liked_pages || pages.pages || []);
        
        for (const page of pageArray) {
          const pageName = page.name || page.page_name || page.title;
          const pageUrl = page.url || page.link || `https://www.facebook.com/${page.id}`;
          const pageId = page.id || page.page_id;
          
          if (pageName && pageId) {
            try {
              await query(
                `INSERT INTO items (title, url, source_type, source_id, metadata)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (source_type, source_id) DO UPDATE SET
                   title = EXCLUDED.title,
                   url = EXCLUDED.url,
                   metadata = EXCLUDED.metadata,
                   updated_at = NOW()
                 RETURNING id`,
                [
                  pageName,
                  pageUrl,
                  'facebook_page',
                  String(pageId),
                  JSON.stringify({ facebookId: pageId, source: 'export' }),
                ]
              );
              pagesImported++;
            } catch (dbError) {
              console.error(`[Facebook] Error saving page ${pageName}:`, dbError);
            }
          }
        }
      }
      
      console.log(`[Facebook] Imported ${pagesImported} pages from export`);
    } catch (error) {
      console.log('[Facebook] No liked_pages directory found or error reading:', error);
    }

    // Parse groups from groups/*.json
    const groupsDir = path.join(exportPath, 'groups');
    try {
      const groupsFiles = await fs.promises.readdir(groupsDir);
      const jsonFiles = groupsFiles.filter(f => f.endsWith('.json'));
      
      for (const file of jsonFiles) {
        const filePath = path.join(groupsDir, file);
        const content = await fs.promises.readFile(filePath, 'utf-8');
        const groups = JSON.parse(content);
        
        // Handle both array and object formats
        const groupArray = Array.isArray(groups) ? groups : (groups.groups || []);
        
        for (const group of groupArray) {
          const groupName = group.name || group.group_name;
          const groupUrl = group.url || group.link || `https://www.facebook.com/groups/${group.id}`;
          const groupId = group.id || group.group_id;
          
          if (groupName && groupId) {
            try {
              await query(
                `INSERT INTO items (title, url, source_type, source_id, metadata)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (source_type, source_id) DO UPDATE SET
                   title = EXCLUDED.title,
                   url = EXCLUDED.url,
                   metadata = EXCLUDED.metadata,
                   updated_at = NOW()
                 RETURNING id`,
                [
                  groupName,
                  groupUrl,
                  'facebook_group',
                  String(groupId),
                  JSON.stringify({ facebookId: groupId, source: 'export' }),
                ]
              );
              groupsImported++;
            } catch (dbError) {
              console.error(`[Facebook] Error saving group ${groupName}:`, dbError);
            }
          }
        }
      }
      
      console.log(`[Facebook] Imported ${groupsImported} groups from export`);
    } catch (error) {
      console.log('[Facebook] No groups directory found or error reading:', error);
    }

    // Also check for single file format (partial export)
    if (pagesImported === 0 && groupsImported === 0) {
      // Try root level files
      const likedPagesFile = path.join(exportPath, 'liked_pages.json');
      const groupsFile = path.join(exportPath, 'groups.json');
      
      try {
        if (await fileExists(likedPagesFile)) {
          const content = await fs.promises.readFile(likedPagesFile, 'utf-8');
          const data = JSON.parse(content);
          const pageArray = Array.isArray(data) ? data : (data.liked_pages || data.pages || []);
          
          for (const page of pageArray) {
            const pageName = page.name || page.page_name || page.title;
            const pageUrl = page.url || page.link || `https://www.facebook.com/${page.id}`;
            const pageId = page.id || page.page_id;
            
            if (pageName && pageId) {
              try {
                await query(
                  `INSERT INTO items (title, url, source_type, source_id, metadata)
                   VALUES ($1, $2, $3, $4, $5)
                   ON CONFLICT (source_type, source_id) DO UPDATE SET
                     title = EXCLUDED.title,
                     url = EXCLUDED.url,
                     metadata = EXCLUDED.metadata,
                     updated_at = NOW()
                   RETURNING id`,
                  [
                    pageName,
                    pageUrl,
                    'facebook_page',
                    String(pageId),
                    JSON.stringify({ facebookId: pageId, source: 'export' }),
                  ]
                );
                pagesImported++;
              } catch (dbError) {
                console.error(`[Facebook] Error saving page ${pageName}:`, dbError);
              }
            }
          }
        }
      } catch (error) {
        console.log('[Facebook] Error reading liked_pages.json:', error);
      }

      try {
        if (await fileExists(groupsFile)) {
          const content = await fs.promises.readFile(groupsFile, 'utf-8');
          const data = JSON.parse(content);
          const groupArray = Array.isArray(data) ? data : (data.groups || []);
          
          for (const group of groupArray) {
            const groupName = group.name || group.group_name;
            const groupUrl = group.url || group.link || `https://www.facebook.com/groups/${group.id}`;
            const groupId = group.id || group.group_id;
            
            if (groupName && groupId) {
              try {
                await query(
                  `INSERT INTO items (title, url, source_type, source_id, metadata)
                   VALUES ($1, $2, $3, $4, $5)
                   ON CONFLICT (source_type, source_id) DO UPDATE SET
                     title = EXCLUDED.title,
                     url = EXCLUDED.url,
                     metadata = EXCLUDED.metadata,
                     updated_at = NOW()
                   RETURNING id`,
                  [
                    groupName,
                    groupUrl,
                    'facebook_group',
                    String(groupId),
                    JSON.stringify({ facebookId: groupId, source: 'export' }),
                  ]
                );
                groupsImported++;
              } catch (dbError) {
                console.error(`[Facebook] Error saving group ${groupName}:`, dbError);
              }
            }
          }
        }
      } catch (error) {
        console.log('[Facebook] Error reading groups.json:', error);
      }
    }
  } else {
    // Single file - try to parse as Facebook export
    const content = await fs.promises.readFile(exportPath, 'utf-8');
    
    try {
      const data = JSON.parse(content);
      
      // Check for liked pages
      const pages = data.liked_pages || data.likes || data.pages || data;
      const pageArray = Array.isArray(pages) ? pages : [];
      
      for (const page of pageArray) {
        const pageName = page.name || page.page_name || page.title;
        const pageUrl = page.url || page.link || (page.id ? `https://www.facebook.com/${page.id}` : null);
        const pageId = page.id || page.page_id;
        
        if (pageName && pageId) {
          try {
            await query(
              `INSERT INTO items (title, url, source_type, source_id, metadata)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (source_type, source_id) DO UPDATE SET
                 title = EXCLUDED.title,
                 url = EXCLUDED.url,
                 metadata = EXCLUDED.metadata,
                 updated_at = NOW()
               RETURNING id`,
              [
                pageName,
                pageUrl || `https://www.facebook.com/${pageId}`,
                'facebook_page',
                String(pageId),
                JSON.stringify({ facebookId: pageId, source: 'export' }),
              ]
            );
            pagesImported++;
          } catch (dbError) {
            console.error(`[Facebook] Error saving page ${pageName}:`, dbError);
          }
        }
      }

      // Check for groups
      const groups = data.groups || data;
      const groupArray = Array.isArray(groups) ? groups : [];
      
      for (const group of groupArray) {
        const groupName = group.name || group.group_name;
        const groupUrl = group.url || group.link || (group.id ? `https://www.facebook.com/groups/${group.id}` : null);
        const groupId = group.id || group.group_id;
        
        if (groupName && groupId) {
          try {
            await query(
              `INSERT INTO items (title, url, source_type, source_id, metadata)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (source_type, source_id) DO UPDATE SET
                 title = EXCLUDED.title,
                 url = EXCLUDED.url,
                 metadata = EXCLUDED.metadata,
                 updated_at = NOW()
               RETURNING id`,
              [
                groupName,
                groupUrl || `https://www.facebook.com/groups/${groupId}`,
                'facebook_group',
                String(groupId),
                JSON.stringify({ facebookId: groupId, source: 'export' }),
              ]
            );
            groupsImported++;
          } catch (dbError) {
            console.error(`[Facebook] Error saving group ${groupName}:`, dbError);
          }
        }
      }
    } catch (parseError) {
      console.error('[Facebook] Error parsing export file:', parseError);
      throw new Error('Invalid export file format');
    }
  }

  console.log(`[Facebook] Export import complete: ${pagesImported} pages, ${groupsImported} groups`);

  return {
    pagesImported,
    groupsImported,
    method: 'export',
  };
}

/**
 * Helper to check if file exists
 */
async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.promises.access(filePath);
    return true;
  } catch {
    return false;
  }
}
