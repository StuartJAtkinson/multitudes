import { google } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import { query } from '../db/index.js';

const oauth2Client = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI ||
    `http://localhost:${process.env.PORT || 3001}/api/import/youtube/callback`
);

export interface YouTubeSubscription {
  id: string;
  title: string;
  description: string | null;
  channelId: string;
  thumbnailUrl: string | null;
}

/**
 * Generate OAuth URL for user authorization
 */
export function getAuthUrl(state: string): string {
  return oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: ['https://www.googleapis.com/auth/youtube.readonly'],
    state,
    prompt: 'consent',
  });
}

/**
 * Exchange authorization code for tokens
 */
export async function exchangeCode(code: string): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}> {
  const { tokens } = await oauth2Client.getToken(code);
  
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
 * Import YouTube subscriptions using refresh token
 */
export async function importSubscriptions(refreshToken: string): Promise<number> {
  oauth2Client.setCredentials({ refresh_token: refreshToken });
  
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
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
 * Check quota status by making a test request
 */
export async function getQuotaStatus(refreshToken: string): Promise<{
  allowed: boolean;
  reason?: string;
  message?: string;
}> {
  oauth2Client.setCredentials({ refresh_token: refreshToken });
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
  
  try {
    await youtube.subscriptions.list({ part: ['id'], mine: true, maxResults: 1 });
    return { allowed: true };
  } catch (error: any) {
    if (error.response?.status === 403) {
      return { 
        allowed: false, 
        reason: 'quota_exceeded',
        message: 'YouTube API quota exceeded. Try again tomorrow.'
      };
    }
    throw error;
  }
}
