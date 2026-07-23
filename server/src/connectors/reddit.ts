// connectors/reddit.ts — subscribed subreddits (following) + saved posts (consumable).
//
// Token source: OAuth 2 (reddit no longer issues PATs for personal use). Token
// shape: { access_token, refresh_token, expires_in } from /api/v1/access_token.

import { query } from '../db/index.js';
import { loadToken } from '../auth/oauthStore.js';

async function getToken(): Promise<string> {
  const c = await loadToken('reddit');
  const t = c?.access_token as string | undefined;
  if (!t) throw new Error('Reddit not configured — connect via Setup');
  return t;
}

async function redditGet<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`https://oauth.reddit.com${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      'User-Agent': 'multitudes:1.0 (by /u/multitudes)',
    },
  });
  if (!res.ok) throw new Error(`Reddit ${path} -> ${res.status}`);
  return res.json() as Promise<T>;
}

interface RedditListing<T> {
  data: { children: Array<{ kind: string; data: T }>; after: string | null };
}
interface RedditSub { id: string; display_name: string; name: string; url: string }
interface RedditSaved { id: string; title: string; permalink: string; url?: string; subreddit_name_prefixed?: string }

export async function importReddit(): Promise<{ subreddits: number; saved: number }> {
  const token = await getToken();
  let subreddits = 0;
  let saved = 0;

  // Subscribed subreddits → following
  // Subscribed subreddits → following
  const subs = await redditGet<RedditListing<RedditSub>>(
    '/subreddits/mine/subscriber?limit=100',
    token,
  );
  for (const c of subs.data.children) {
    const d = c.data;
    if (!d?.id) continue;
    try {
      await query(
        `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
         VALUES ($1, $2, 'reddit_subreddit', $3, $4, 'following')
         ON CONFLICT (source_type, source_id) DO UPDATE SET
           title = EXCLUDED.title, url = EXCLUDED.url, metadata = EXCLUDED.metadata,
           kind = EXCLUDED.kind, updated_at = NOW()`,
        [`r/${d.display_name}`, `https://www.reddit.com${d.url ?? `/r/${d.name}`}`, d.id, JSON.stringify({ name: d.name })],
      );
      subreddits++;
    } catch (e) {
      console.error(`[Reddit] error saving r/${d.display_name}:`, e);
    }
  }

  // Saved posts → consumable (paginated)
  let after: string | null = null;
  do {
    const savedUrl: string = after ? `/me/saved?limit=100&after=${after}` : '/me/saved?limit=100';
    const savedData: RedditListing<RedditSaved> = await redditGet<RedditListing<RedditSaved>>(savedUrl, token);
    for (const c of savedData.data.children) {
      const d = c.data;
      if (!d?.id) continue;
      try {
        await query(
          `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
           VALUES ($1, $2, 'reddit_save', $3, $4, 'consumable')
           ON CONFLICT (source_type, source_id) DO UPDATE SET
             title = EXCLUDED.title, url = EXCLUDED.url, metadata = EXCLUDED.metadata,
             kind = EXCLUDED.kind, updated_at = NOW()`,
          [
            d.title,
            d.url ?? `https://www.reddit.com${d.permalink}`,
            d.id,
            JSON.stringify({ kind: c.kind, subreddit: d.subreddit_name_prefixed }),
          ],
        );
        saved++;
      } catch (e) {
        console.error(`[Reddit] error saving ${d.id}:`, e);
      }
    }
    after = savedData.data.after;
  } while (after);

  return { subreddits, saved };
}
