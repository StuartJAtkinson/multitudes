// connectors/x.ts — bookmarks (consumable) + liked (consumable) + following (following).
//
// Token source: OAuth 2.0 with PKCE. X severely restricts write endpoints but
// read endpoints (bookmarks, likes, follows) are still available on the free
// tier. Token shape from /2/oauth2/token: { access_token, refresh_token }.

import { query } from '../db/index.js';
import { loadToken } from '../auth/oauthStore.js';

async function getToken(): Promise<string> {
  const c = await loadToken('x');
  const t = c?.access_token as string | undefined;
  if (!t) throw new Error('X not configured — connect via Setup');
  return t;
}

async function xGet<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`https://api.x.com/2${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`X ${path} -> ${res.status} ${body.slice(0, 120)}`);
  }
  return res.json() as Promise<T>;
}

interface XUser { id: string; username: string; name: string }
interface XTweet { id: string; text: string }

export async function importX(): Promise<{ bookmarks: number; likes: number; follows: number }> {
  const token = await getToken();
  const me = await xGet<{ data: XUser }>('/users/me', token);

  let bookmarks = 0;
  try {
    let nextToken: string | undefined;
    do {
      const params = new URLSearchParams({ max_results: '100' });
      if (nextToken) params.set('pagination_token', nextToken);
      const data = await xGet<{ data?: XTweet[]; meta?: { next_token?: string } }>(
        `/users/${me.data.id}/bookmarks?${params}`, token,
      );
      for (const t of data.data ?? []) {
        await query(
          `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
           VALUES ($1, $2, 'x_bookmark', $3, $4, 'consumable')
           ON CONFLICT (source_type, source_id) DO UPDATE SET
             title = EXCLUDED.title, url = EXCLUDED.url, metadata = EXCLUDED.metadata,
             kind = EXCLUDED.kind, updated_at = NOW()`,
          [t.text.slice(0, 200), `https://x.com/i/web/status/${t.id}`, t.id, JSON.stringify({})],
        );
        bookmarks++;
      }
      nextToken = data.meta?.next_token;
    } while (nextToken);
  } catch (e) {
    console.error('[X] bookmarks failed (likely plan-limited):', (e as Error).message);
  }

  let likes = 0;
  try {
    const data = await xGet<{ data?: XTweet[] }>(`/users/${me.data.id}/liked_tweets?max_results=100`, token);
    for (const t of data.data ?? []) {
      await query(
        `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
         VALUES ($1, $2, 'x_like', $3, $4, 'consumable')
         ON CONFLICT (source_type, source_id) DO UPDATE SET
           title = EXCLUDED.title, url = EXCLUDED.url, metadata = EXCLUDED.metadata,
           kind = EXCLUDED.kind, updated_at = NOW()`,
        [t.text.slice(0, 200), `https://x.com/i/web/status/${t.id}`, t.id, JSON.stringify({})],
      );
      likes++;
    }
  } catch (e) {
    console.error('[X] liked tweets failed:', (e as Error).message);
  }

  let follows = 0;
  try {
    let nextToken: string | undefined;
    do {
      const params = new URLSearchParams({ max_results: '1000' });
      if (nextToken) params.set('pagination_token', nextToken);
      const data = await xGet<{ data?: XUser[]; meta?: { next_token?: string } }>(
        `/users/${me.data.id}/following?${params}`, token,
      );
      for (const u of data.data ?? []) {
        await query(
          `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
           VALUES ($1, $2, 'x_follow', $3, $4, 'following')
           ON CONFLICT (source_type, source_id) DO UPDATE SET
             title = EXCLUDED.title, url = EXCLUDED.url, metadata = EXCLUDED.metadata,
             kind = EXCLUDED.kind, updated_at = NOW()`,
          [`@${u.username}`, `https://x.com/${u.username}`, u.id, JSON.stringify({ name: u.name })],
        );
        follows++;
      }
      nextToken = data.meta?.next_token;
    } while (nextToken);
  } catch (e) {
    console.error('[X] follows failed:', (e as Error).message);
  }

  return { bookmarks, likes, follows };
}
