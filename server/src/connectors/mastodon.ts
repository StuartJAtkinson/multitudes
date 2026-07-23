// connectors/mastodon.ts — favourited (consumable) + followed accounts (following).
//
// Token source: user-supplied PAT via Setup. Mastodon doesn't require OAuth for
// personal-use read scopes (apps are per-instance). instance + access_token.

import { query } from '../db/index.js';
import { loadToken } from '../auth/oauthStore.js';

interface Creds { instance: string; accessToken: string }

async function getCreds(): Promise<Creds> {
  const c = await loadToken('mastodon');
  const instance = c?.instance as string | undefined;
  const accessToken = c?.accessToken as string | undefined;
  if (!instance || !accessToken) {
    throw new Error('Mastodon not configured — save instance + access token in Setup');
  }
  return { instance: instance.replace(/\/$/, ''), accessToken };
}

// ponytail: unified fetcher with Mastodon's Link-based pagination.
async function paginate<T>(url: string, token: string, mutate: (items: T[]) => Promise<void>): Promise<number> {
  let next: string | null = url;
  let total = 0;
  while (next) {
    const res: Response = await fetch(next, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Mastodon ${next} -> ${res.status}`);
    const link = res.headers.get('link');
    const body = (await res.json()) as T[];
    await mutate(body);
    total += body.length;
    next = null;
    if (link) {
      const m = link.match(/<([^>]+)>;\s*rel="next"/);
      if (m) next = m[1];
    }
  }
  return total;
}

export async function importMastodon(): Promise<{ favourites: number; follows: number }> {
  const { instance, accessToken } = await getCreds();
  let favourites = 0;
  let follows = 0;

  favourites = await paginate(`${instance}/api/v1/favourites?limit=40`, accessToken, async (rows) => {
    for (const post of rows as Array<Record<string, unknown>>) {
      const url = String(post.url ?? post.uri ?? '');
      if (!url) continue;
      await query(
        `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
         VALUES ($1, $2, 'mastodon_favourite', $3, $4, 'consumable')
         ON CONFLICT (source_type, source_id) DO UPDATE SET
           title = EXCLUDED.title,
           url = EXCLUDED.url,
           metadata = EXCLUDED.metadata,
           kind = EXCLUDED.kind,
           updated_at = NOW()`,
        [
          String(post.content ? htmlToText(String(post.content)).slice(0, 200) : url.slice(0, 80)),
          url,
          String(post.id ?? url),
          JSON.stringify({ instance, account: post.account }),
        ],
      );
    }
  });

  follows = await paginate(`${instance}/api/v1/followed_accounts?limit=80`, accessToken, async (rows) => {
    for (const acct of rows as Array<Record<string, unknown>>) {
      const handle = String(acct.acct ?? '');
      if (!handle) continue;
      const acctId = String(acct.id ?? handle);
      const url = `${instance}/@${handle}`;
      await query(
        `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
         VALUES ($1, $2, 'mastodon_follow', $3, $4, 'following')
         ON CONFLICT (source_type, source_id) DO UPDATE SET
           title = EXCLUDED.title,
           url = EXCLUDED.url,
           metadata = EXCLUDED.metadata,
           kind = EXCLUDED.kind,
           updated_at = NOW()`,
        [`@${handle}`, url, acctId, JSON.stringify({ instance, displayName: acct.display_name })],
      );
    }
  });

  return { favourites, follows };
}

// ponytail: extract first ~200 chars of plain text from HTML; sufficient for titles.
function htmlToText(html: string): string {
  return html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}
