import { query } from '../db/index.js';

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

interface FollowRecord {
  subject: {
    did: string;
    declaration: {
      cid: string;
      actorType: string;
    };
  };
  createdAt: string;
  recordedAt: string;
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

export async function importBluesky(handle: string, appPassword: string): Promise<number> {
  // Create session to get access token
  const session = await createSession(handle, appPassword);
  
  let imported = 0;
  let cursor: string | undefined;
  
  // Paginate through all follows
  do {
    const result = await getFollows(session.accessJwt, session.did, cursor);
    
    for (const follow of result.follows) {
      try {
        await query(
          `INSERT INTO items (title, url, source_type, source_id, description, metadata)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (source_type, source_id) DO UPDATE SET
             title = EXCLUDED.title,
             url = EXCLUDED.url,
             description = EXCLUDED.description,
             metadata = EXCLUDED.metadata,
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

export async function getBlueskyUser(handle: string, appPassword: string): Promise<{ did: string; handle: string; displayName?: string }> {
  const session = await createSession(handle, appPassword);
  
  return {
    did: session.did,
    handle: session.handle,
  };
}
