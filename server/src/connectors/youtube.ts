import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import { query } from '../db/index.js';
import { loadToken } from '../auth/oauthStore.js';

// REDIRECT_URI now points at the unified /api/setup/oauth/youtube/callback
// rather than /api/import/youtube/callback. The Setup UI's Connect button hits
// /api/setup/oauth/youtube/start which uses mintState() to thread `source`
// through the OAuth callback.
const REDIRECT_URI =
  process.env.GOOGLE_REDIRECT_URI ||
  `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/youtube/callback`;

function makeOAuthClient(): OAuth2Client {
  return new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    REDIRECT_URI,
  );
}

export interface YouTubeSubscription {
  id: string;
  title: string;
  description: string | null;
  channelId: string;
  thumbnailUrl: string | null;
}

/**
 * Generate OAuth URL for user authorization.
 * The `state` MUST be minted via auth/oauth.ts#mintState('youtube') — the
 * callback in routes/oauth_callbacks.ts uses consumeState(state) to confirm
 * the flow originated here.
 */
export function getAuthUrl(state: string): string {
  return makeOAuthClient().generateAuthUrl({
    access_type: 'offline',
    scope: ['https://www.googleapis.com/auth/youtube.readonly'],
    state,
    prompt: 'consent',
  });
}

/**
 * Exchange authorization code for tokens. Caller persists the result into
 * oauth_tokens via saveToken('youtube', {...}); we no longer ship them in
 * the redirect URL.
 */
export async function exchangeCode(code: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}> {
  const { tokens } = await makeOAuthClient().getToken(code);

  if (!tokens.access_token || !tokens.refresh_token) {
    throw new Error('Failed to obtain access and refresh tokens');
  }

  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: tokens.expiry_date || Date.now() + 3600000,
  };
}

/**
 * Import YouTube subscriptions using the refresh token stored in oauth_tokens.
 * Subscriptions → kind='following'.
 */
export async function importSubscriptions(): Promise<number> {
  const creds = await loadToken('youtube');
  const refreshToken = creds?.refreshToken as string | undefined;
  if (!refreshToken) {
    throw new Error('YouTube not configured — connect via Setup first');
  }

  const client = makeOAuthClient();
  client.setCredentials({ refresh_token: refreshToken });

  const youtube = google.youtube({ version: 'v3', auth: client });
  let imported = 0;
  let nextPageToken: string | undefined;

  do {
    const response = await youtube.subscriptions.list({
      part: ['snippet', 'contentDetails'],
      mine: true,
      maxResults: 50,
      pageToken: nextPageToken,
    });

    for (const sub of response.data.items || []) {
      const snippet = sub.snippet!;
      const channelId = snippet.resourceId!.channelId!;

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
            snippet.title!,
            `https://www.youtube.com/channel/${channelId}`,
            'youtube_subscription',
            channelId,
            snippet.description || null,
            JSON.stringify({
              channelId,
              thumbnail: snippet.thumbnails?.default?.url,
            }),
          ]
        );
        imported++;
      } catch (error) {
        console.error(`Error importing subscription ${snippet.title}:`, error);
      }
    }

    nextPageToken = response.data.nextPageToken || undefined;
  } while (nextPageToken);

  return imported;
}

/**
 * Check quota status using the stored refresh token.
 */
export async function getQuotaStatus(): Promise<{
  allowed: boolean;
  reason?: string;
  message?: string;
}> {
  const creds = await loadToken('youtube');
  const refreshToken = creds?.refreshToken as string | undefined;
  if (!refreshToken) {
    return { allowed: false, reason: 'not_configured', message: 'YouTube not configured' };
  }

  const client = makeOAuthClient();
  client.setCredentials({ refresh_token: refreshToken });
  const youtube = google.youtube({ version: 'v3', auth: client });

  try {
    await youtube.subscriptions.list({ part: ['id'], mine: true, maxResults: 1 });
    return { allowed: true };
  } catch (error: unknown) {
    const e = error as { response?: { status?: number } };
    if (e.response?.status === 403) {
      return {
        allowed: false,
        reason: 'quota_exceeded',
        message: 'YouTube API quota exceeded. Try again tomorrow.',
      };
    }
    throw error;
  }
}
