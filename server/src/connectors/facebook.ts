import { query } from '../db/index.js';
import fs from 'fs';
import path from 'path';

// Facebook OAuth configuration. Constants now match env-var names verbatim
// (FACEBOOK_APP_ID / FACEBOOK_APP_SECRET), closing the misleading error
// message noted in ISSUES.md. REDIRECT_URI points at the unified
// /api/setup/oauth/facebook/callback rather than /api/import/facebook/callback.
const FACEBOOK_APP_ID = process.env.FACEBOOK_APP_ID;
const FACEBOOK_APP_SECRET = process.env.FACEBOOK_APP_SECRET;
const FACEBOOK_REDIRECT_URI =
  process.env.FACEBOOK_REDIRECT_URI ||
  `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/facebook/callback`;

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
 * Generate OAuth URL for Facebook Login.
 * `state` must be minted via auth/oauth.ts#mintState('facebook'); the callback
 * in routes/oauth_callbacks.ts routes via consumeState(state) → exchangeFacebookCode.
 *
 * These permissions require Facebook App Review for non-test users.
 */
export function getFacebookAuthUrl(state: string): string {
  if (!FACEBOOK_APP_ID) {
    throw new Error('Facebook OAuth not configured — set FACEBOOK_APP_ID in .env');
  }

  const params = new URLSearchParams({
    client_id: FACEBOOK_APP_ID,
    redirect_uri: FACEBOOK_REDIRECT_URI,
    state,
    scope: 'pages_show_list,groups_show_list,user_likes',
    response_type: 'code',
  });

  return `https://www.facebook.com/v18.0/dialog/oauth?${params.toString()}`;
}

/**
 * Exchange authorization code for an access token. Caller persists the result
 * via saveToken('facebook', {...}). Token never leaves the server.
 */
export async function exchangeFacebookCode(code: string): Promise<{
  accessToken: string;
  expiresAt: number;
}> {
  if (!FACEBOOK_APP_ID || !FACEBOOK_APP_SECRET) {
    throw new Error('Facebook OAuth not configured — set FACEBOOK_APP_ID and FACEBOOK_APP_SECRET in .env');
  }

  const params = new URLSearchParams({
    client_id: FACEBOOK_APP_ID,
    client_secret: FACEBOOK_APP_SECRET,
    redirect_uri: FACEBOOK_REDIRECT_URI,
    code,
  });

  const response = await fetch(`${FB_GRAPH_BASE}/oauth/access_token?${params}`);

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to exchange code: ${error}`);
  }

  const data = await response.json() as { access_token?: string; error?: unknown };

  if (!data.access_token) {
    throw new Error('No access token returned');
  }

  // Long-lived tokens expire in ~60 days
  return {
    accessToken: data.access_token,
    expiresAt: Date.now() + (60 * 24 * 60 * 60 * 1000), // 60 days
  };
}

// Like-group INSERT, kind='consumable' (likes/groups are bookmarks, not follows).
async function insertItem(args: { title: string; url: string; source_type: string; source_id: string; metadata: object }) {
  await query(
    `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
     VALUES ($1, $2, $3, $4, $5, 'consumable')
     ON CONFLICT (source_type, source_id) DO UPDATE SET
       title = EXCLUDED.title,
       url = EXCLUDED.url,
       metadata = EXCLUDED.metadata,
       kind = EXCLUDED.kind,
       updated_at = NOW()
     RETURNING id`,
    [args.title, args.url, args.source_type, args.source_id, JSON.stringify(args.metadata)],
  );
}

/**
 * Run a Graph API path with the given token. Throws FALLBACK: on permission-
 * blocked responses so the route layer can trigger the export-upload fallback.
 */
async function graphGet<T>(path: string, accessToken: string): Promise<T> {
  const url = `${FB_GRAPH_BASE}${path}${path.includes('?') ? '&' : '?'}access_token=${accessToken}&limit=100`;
  const res = await fetch(url);
  if (!res.ok) {
    const errorText = await res.text();
    if (res.status === 403 || res.status === 400) {
      try {
        const errData = JSON.parse(errorText);
        if (errData.error?.code === 190 || /permission/i.test(errData.error?.message ?? '')) {
          throw new Error(`FALLBACK: ${errData.error?.message ?? 'permission blocked'}`);
        }
      } catch (e) {
        if ((e as Error).message.startsWith('FALLBACK:')) throw e;
      }
    }
    throw new Error(`Graph API ${path} failed: ${res.status} ${errorText.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

/**
 * Import Facebook pages and groups via Graph API using the stored token.
 * Will throw `FALLBACK:` on permission errors so the route can offer the
 * export-upload path.
 */
export async function importFacebook(): Promise<FacebookImportResult> {
  const { loadToken } = await import('../auth/oauthStore.js');
  const creds = await loadToken('facebook');
  const accessToken = creds?.accessToken as string | undefined;
  if (!accessToken) {
    throw new Error('Facebook not configured — connect via Setup or upload your data export');
  }
  console.log('[Facebook] Starting API import with stored access token...');

  let pagesImported = 0;
  let groupsImported = 0;

  try {
    const pagesData = await graphGet<{ data?: Array<{ id: string; name: string }> }>(
      '/me/likes?fields=id,name',
      accessToken,
    );
    for (const page of pagesData.data || []) {
      try {
        await insertItem({
          title: page.name,
          url: `https://www.facebook.com/${page.id}`,
          source_type: 'facebook_page',
          source_id: page.id,
          metadata: { facebookId: page.id },
        });
        pagesImported++;
      } catch (e) {
        console.error(`[Facebook] Error saving page ${page.name}:`, e);
      }
    }
    console.log(`[Facebook] Imported ${pagesImported} pages via API`);
  } catch (e) {
    const msg = (e as Error).message ?? '';
    if (msg.startsWith('FALLBACK:')) throw e;
    console.error('[Facebook] Error fetching pages:', e);
  }

  try {
    const groupsData = await graphGet<{ data?: Array<{ id: string; name: string }> }>(
      '/me/groups?fields=id,name',
      accessToken,
    );
    for (const group of groupsData.data || []) {
      try {
        await insertItem({
          title: group.name,
          url: `https://www.facebook.com/groups/${group.id}`,
          source_type: 'facebook_group',
          source_id: group.id,
          metadata: { facebookId: group.id },
        });
        groupsImported++;
      } catch (e) {
        console.error(`[Facebook] Error saving group ${group.name}:`, e);
      }
    }
    console.log(`[Facebook] Imported ${groupsImported} groups via API`);
  } catch (e) {
    const msg = (e as Error).message ?? '';
    if (msg.startsWith('FALLBACK:')) throw e;
    console.error('[Facebook] Error fetching groups:', e);
  }

  return { pagesImported, groupsImported, method: 'api' };
}

/**
 * Parse a Facebook data export and write liked pages + groups.
 * Accepts a directory or a single file with arrays.
 *
 * ponytail: the original had three near-identical INSERT blocks; this version
 * routes everything through insertItem() and the directory-walk is one helper.
 */
export async function importFacebookExport(exportPath: string): Promise<FacebookImportResult> {
  console.log('[Facebook] Starting export import from:', exportPath);

  let pagesImported = 0;
  let groupsImported = 0;

  const likedPagesFiles: string[] = [];
  const groupFiles: string[] = [];

  const stats = await fs.promises.stat(exportPath);
  if (stats.isDirectory()) {
    const collectJson = async (dir: string) => {
      try {
        const entries = await fs.promises.readdir(dir);
        return entries.filter((f) => f.endsWith('.json')).map((f) => path.join(dir, f));
      } catch {
        return [];
      }
    };
    likedPagesFiles.push(...(await collectJson(path.join(exportPath, 'liked_pages'))));
    groupFiles.push(...(await collectJson(path.join(exportPath, 'groups'))));
    if (likedPagesFiles.length === 0 && groupFiles.length === 0) {
      const rootLiked = path.join(exportPath, 'liked_pages.json');
      const rootGroups = path.join(exportPath, 'groups.json');
      if (fs.existsSync(rootLiked)) likedPagesFiles.push(rootLiked);
      if (fs.existsSync(rootGroups)) groupFiles.push(rootGroups);
    }
  } else {
    likedPagesFiles.push(exportPath);
  }

  for (const file of likedPagesFiles) {
    const data = JSON.parse(await fs.promises.readFile(file, 'utf-8'));
    const pageArray = Array.isArray(data) ? data : data.liked_pages ?? data.pages ?? [];
    for (const page of pageArray) {
      const name = page.name ?? page.page_name ?? page.title;
      const id = page.id ?? page.page_id;
      if (!name || !id) continue;
      const url = page.url ?? page.link ?? `https://www.facebook.com/${id}`;
      try {
        await insertItem({
          title: name,
          url,
          source_type: 'facebook_page',
          source_id: String(id),
          metadata: { facebookId: id, source: 'export' },
        });
        pagesImported++;
      } catch (e) {
        console.error(`[Facebook] Error saving page ${name}:`, e);
      }
    }
  }

  for (const file of groupFiles) {
    const data = JSON.parse(await fs.promises.readFile(file, 'utf-8'));
    const groupArray = Array.isArray(data) ? data : data.groups ?? [];
    for (const group of groupArray) {
      const name = group.name ?? group.group_name;
      const id = group.id ?? group.group_id;
      if (!name || !id) continue;
      const url = group.url ?? group.link ?? `https://www.facebook.com/groups/${id}`;
      try {
        await insertItem({
          title: name,
          url,
          source_type: 'facebook_group',
          source_id: String(id),
          metadata: { facebookId: id, source: 'export' },
        });
        groupsImported++;
      } catch (e) {
        console.error(`[Facebook] Error saving group ${name}:`, e);
      }
    }
  }

  console.log(`[Facebook] Export import complete: ${pagesImported} pages, ${groupsImported} groups`);
  return { pagesImported, groupsImported, method: 'export' };
}
