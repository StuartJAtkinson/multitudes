import { query } from '../db/index.js';
import { loadToken, saveToken } from '../auth/oauthStore.js';

export interface BlueskyFollow {
  did: string;
  handle: string;
  displayName?: string;
  avatar?: string;
  indexedAt: string;
}

interface AtProtoSession {
  accessJwt: string;
  refreshJwt: string;
  handle: string;
  did: string;
}

interface GetFollowsResponse {
  subject: {
    did: string;
    handle: string;
    displayName?: string;
    avatar?: string;
  };
  cursor?: string;
  follows: Array<{
    did: string;
    handle: string;
    displayName?: string;
    avatar?: string;
  }>;
}

async function createSession(handle: string, appPassword: string): Promise<AtProtoSession> {
  const response = await fetch('https://bsky.social/xrpc/com.atproto.server.createSession', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      identifier: handle,
      password: appPassword,
    }),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to create AT Protocol session: ${response.status} ${error}`);
  }

  return response.json() as Promise<AtProtoSession>;
}

async function refreshSession(refreshJwt: string): Promise<AtProtoSession> {
  const response = await fetch('https://bsky.social/xrpc/com.atproto.server.refreshSession', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${refreshJwt}`,
    },
  });
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to refresh AT Protocol session: ${response.status} ${error}`);
  }
  return response.json() as Promise<AtProtoSession>;
}

async function getFollows(accessToken: string, did: string, cursor?: string): Promise<{ follows: BlueskyFollow[]; cursor?: string }> {
  const url = new URL('https://bsky.social/xrpc/app.bsky.graph.getFollows');
  url.searchParams.set('actor', did);
  if (cursor) {
    url.searchParams.set('cursor', cursor);
  }

  const response = await fetch(url.toString(), {
    headers: {
      'Authorization': `Bearer ${accessToken}`,
    },
  });

  if (response.status === 429) {
    const retryAfter = response.headers.get('Retry-After') || '60';
    throw new Error(`Rate limited. Retry after ${retryAfter} seconds.`);
  }

  if (response.status === 400) {
    // ExpiredToken (or InvalidToken). Surface as a typed error so the caller
    // can refresh via refreshJwt and retry once.
    const body = await response.text();
    if (body.includes('ExpiredToken') || body.includes('InvalidToken')) {
      throw new BlueskyTokenError(body);
    }
    throw new Error(`Failed to get follows: ${response.status} ${body}`);
  }

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get follows: ${response.status} ${error}`);
  }

  const data = await response.json() as GetFollowsResponse;

  return {
    follows: data.follows.map((follow) => ({
      did: follow.did,
      handle: follow.handle,
      displayName: follow.displayName,
      avatar: follow.avatar,
      indexedAt: new Date().toISOString(),
    })),
    cursor: data.cursor,
  };
}

class BlueskyTokenError extends Error {
  constructor(body: string) {
    super(`Bluesky token error: ${body}`);
    this.name = 'BlueskyTokenError';
  }
}

// Reads handle + app password from oauth_tokens (saved via
// POST /api/setup/credentials/bluesky). Follows are subscriptions → kind='following'.
// The AT Protocol session (accessJwt + refreshJwt) is persisted into the same
// oauth_tokens blob so we can refresh across imports without prompting again.
export async function importBluesky(): Promise<number> {
  const creds = await loadToken('bluesky');
  const handle = creds?.handle as string | undefined;
  const appPassword = creds?.appPassword as string | undefined;
  if (!handle || !appPassword || !creds) {
    throw new Error('Bluesky not configured — save handle + app password in Setup first');
  }

  // Prefer a previously-persisted session; fall back to createSession on first
  // run (or after the user re-saves credentials in Setup).
  let session: AtProtoSession = creds.refreshJwt && creds.accessJwt && creds.did
    ? { accessJwt: creds.accessJwt as string, refreshJwt: creds.refreshJwt as string, handle, did: creds.did as string }
    : await persistSession(await createSession(handle, appPassword), { handle, appPassword });

  let imported = 0;
  let cursor: string | undefined;

  do {
    let result: { follows: BlueskyFollow[]; cursor?: string };
    try {
      result = await getFollows(session.accessJwt, session.did, cursor);
    } catch (e) {
      if (!(e instanceof BlueskyTokenError)) throw e;
      // Token expired/Invalid — refresh, recreate, or give up.
      session = await recoverSession(session, { handle, appPassword });
      result = await getFollows(session.accessJwt, session.did, cursor);
    }

    for (const follow of result.follows) {
      try {
        await query(
          `INSERT INTO items (title, url, source_type, source_id, description, metadata, kind)
           VALUES ($1, $2, $3, $4, $5, $6, 'following')
           ON CONFLICT (source_type, source_id) DO UPDATE SET
             title = EXCLUDED.title,
             url = EXCLUDED.url,
             description = EXCLUDED.description,
             metadata = EXCLUDED.metadata,
             kind = EXCLUDED.kind,
             updated_at = NOW()
           RETURNING id`,
          [
            follow.handle,
            `https://bsky.app/profile/${follow.handle}`,
            'bluesky_follow',
            follow.did,
            follow.displayName || null,
            JSON.stringify({
              handle: follow.handle,
              displayName: follow.displayName || null,
              avatar: follow.avatar || null,
              indexedAt: follow.indexedAt,
            }),
          ]
        );
        imported++;
      } catch (error) {
        console.error(`Error importing follow ${follow.handle}:`, error);
      }
    }

    cursor = result.cursor;
  } while (cursor);

  return imported;
}

// Persist the session alongside the original credentials so subsequent imports
// don't need to createSession again. saveToken replaces the whole blob, so we
// merge explicitly.
async function persistSession(
  session: AtProtoSession,
  creds: { handle: string; appPassword: string },
): Promise<AtProtoSession> {
  await saveToken('bluesky', { ...creds, ...session });
  return session;
}

// Refresh path: prefer refreshSession (one round-trip, no password). If the
// refreshJwt is itself rejected (revoked / rotated), recreate from the
// app password saved in Setup. Only re-prompting the user is "give up".
async function recoverSession(
  session: AtProtoSession,
  creds: { handle: string; appPassword: string },
): Promise<AtProtoSession> {
  try {
    return await persistSession(await refreshSession(session.refreshJwt), creds);
  } catch {
    return await persistSession(await createSession(creds.handle, creds.appPassword), creds);
  }
}

export async function getBlueskyUser(handle: string, appPassword: string): Promise<{ did: string; handle: string; displayName?: string }> {
  const session = await createSession(handle, appPassword);

  return {
    did: session.did,
    handle: session.handle,
  };
}
