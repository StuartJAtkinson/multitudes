// connectors/youtube_watchlater.ts — Watch Later + saved playlists ("Save for later").
//
// Reuses the YouTube OAuth token (source 'youtube'); declaratively separate
// from subscriptions because it's a different kind ('consumable') and a
// different user intent (bookmarks vs subscriptions).
//
// Uses playlistItems.list on the user's "WL" (Watch Later) and "HL" (History)
// playlists, plus any user-saved playlists returned by playlists.list?mine=true.

import { OAuth2Client } from 'google-auth-library';
import { google } from 'googleapis';
import { loadToken } from '../auth/oauthStore.js';

const REDIRECT_URI =
  process.env.GOOGLE_REDIRECT_URI ||
  `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/youtube_watchlater/callback`;

function makeOAuthClient(): OAuth2Client {
  return new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    REDIRECT_URI,
  );
}

export async function importYouTubeWatchLater(): Promise<{ items: number; playlists: number }> {
  const creds = await loadToken('youtube'); // reuses the same token row
  const refreshToken = creds?.refreshToken as string | undefined;
  if (!refreshToken) {
    throw new Error('YouTube not configured — connect via Setup first (Watch Later shares the token)');
  }
  const client = makeOAuthClient();
  client.setCredentials({ refresh_token: refreshToken });
  const youtube = google.youtube({ version: 'v3', auth: client });

  let items = 0;
  let playlists = 0;

  // User's own playlists (incl. Watch Later).
  let nextPageToken: string | undefined;
  const watchLaterIds: string[] = [];
  do {
    const pls = await youtube.playlists.list({
      part: ['id', 'snippet', 'status'],
      mine: true,
      maxResults: 50,
      pageToken: nextPageToken,
    });
    for (const p of pls.data.items ?? []) {
      playlists++;
      if (p.snippet?.title?.toLowerCase().includes('watch later') || p.id === 'WL') {
        if (p.id) watchLaterIds.push(p.id);
      }
    }
    nextPageToken = pls.data.nextPageToken ?? undefined;
  } while (nextPageToken);

  // Walk each Watch-Later-like playlist for items.
  for (const playlistId of watchLaterIds) {
    let pageToken: string | undefined;
    do {
      const page = await youtube.playlistItems.list({
        part: ['snippet', 'contentDetails'],
        playlistId,
        maxResults: 50,
        pageToken,
      });
      for (const it of page.data.items ?? []) {
        const sn = it.snippet;
        const videoId = sn?.resourceId?.videoId;
        if (!videoId || !sn) continue;
        // Lazy-import query to avoid boot cost when this connector is unused.
        const { query } = await import('../db/index.js');
        try {
          await query(
            `INSERT INTO items (title, url, source_type, source_id, description, metadata, kind)
             VALUES ($1, $2, 'youtube_watchlater', $3, $4, $5, 'consumable')
             ON CONFLICT (source_type, source_id) DO UPDATE SET
               title = EXCLUDED.title, url = EXCLUDED.url, description = EXCLUDED.description,
               metadata = EXCLUDED.metadata, kind = EXCLUDED.kind, updated_at = NOW()`,
            [
              sn.title ?? '(untitled)',
              `https://www.youtube.com/watch?v=${videoId}`,
              videoId,
              sn.description ?? null,
              JSON.stringify({ playlistId, thumbnail: sn.thumbnails?.default?.url, publishedAt: sn.publishedAt }),
            ],
          );
          items++;
        } catch (e) {
          console.error(`[YouTubeWatchLater] ${videoId}:`, e);
        }
      }
      pageToken = page.data.nextPageToken ?? undefined;
    } while (pageToken);
  }

  return { items, playlists };
}
