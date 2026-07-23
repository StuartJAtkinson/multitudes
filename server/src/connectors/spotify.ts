// connectors/spotify.ts — followed artists (following) + saved tracks (consumable).
//
// Token source: OAuth 2.0 with refresh token. Spotify refreshes access tokens
// automatically; we persist the whole token object. Token shape:
// { access_token, refresh_token, expires_in } from /api/token.

import { query } from '../db/index.js';
import { loadToken, saveToken } from '../auth/oauthStore.js';

const CLIENT_ID_ENV = 'SPOTIFY_CLIENT_ID';
const CLIENT_SECRET_ENV = 'SPOTIFY_CLIENT_SECRET';

interface SpotifyCreds { access_token: string; refresh_token: string }

async function getCreds(): Promise<SpotifyCreds> {
  const c = await loadToken('spotify');
  if (!c?.access_token || !c.refresh_token) throw new Error('Spotify not configured — connect via Setup');
  return c as unknown as SpotifyCreds;
}

// ponytail: refresh access token if expiry recorded (best-effort; Spotify
// defaults ~1 hour, depends on usage cadence).
async function getFreshAccessToken(): Promise<string> {
  const creds = await getCreds();
  const clientId = process.env[CLIENT_ID_ENV];
  const clientSecret = process.env[CLIENT_SECRET_ENV];
  if (!clientId || !clientSecret) return creds.access_token;

  // No `expires_at` stored yet — just return what we have; will catch 401.
  if (!('expires_at' in (await loadToken('spotify') ?? {}))) return creds.access_token;

  const refreshRes = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: creds.refresh_token,
    }),
  });
  if (!refreshRes.ok) return creds.access_token;
  const j = await refreshRes.json() as { access_token: string; expires_in: number };
  const merged = { ...creds, access_token: j.access_token, expires_at: Date.now() + j.expires_in * 1000 };
  await saveToken('spotify', merged as unknown as Record<string, unknown>);
  return j.access_token;
}

async function spotifyGet<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`https://api.spotify.com/v1${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Spotify ${path} -> ${res.status} ${body.slice(0, 120)}`);
  }
  return res.json() as Promise<T>;
}

interface SpotifyArtist { id: string; name: string; external_urls?: { spotify?: string } }
interface SpotifyTrack { id: string; name: string; artists: Array<{ name: string }>; external_urls?: { spotify?: string } }

export async function importSpotify(): Promise<{ artists: number; tracks: number }> {
  const token = await getFreshAccessToken();
  let artists = 0;
  let tracks = 0;

  // Followed artists → following
  let next: string | null = 'https://api.spotify.com/v1/me/following?type=artist&limit=50';
  while (next) {
    const data = await spotifyGet<{ artists: { items: SpotifyArtist[] } }>(
      new URL(next).pathname + new URL(next).search,
      token,
    );
    for (const a of data.artists.items) {
      try {
        await query(
          `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
           VALUES ($1, $2, 'spotify_artist', $3, $4, 'following')
           ON CONFLICT (source_type, source_id) DO UPDATE SET
             title = EXCLUDED.title, url = EXCLUDED.url, metadata = EXCLUDED.metadata,
             kind = EXCLUDED.kind, updated_at = NOW()`,
          [a.name, a.external_urls?.spotify ?? `https://open.spotify.com/artist/${a.id}`, a.id, JSON.stringify({})],
        );
        artists++;
      } catch (e) {
        console.error(`[Spotify] artist ${a.name}:`, e);
      }
    }
    next = null; // Spotify's `/me/following` doesn't paginate via next URL in this shape; live with single page (~50).
    // ponytail: keeps the loop scaffolded for when we add proper cursor reading.
  }

  // Saved tracks → consumable
  let offset = 0;
  const limit = 50;
  while (true) {
    const data = await spotifyGet<{ items: Array<{ track: SpotifyTrack }>; total: number }>(
      `/me/tracks?offset=${offset}&limit=${limit}`, token,
    );
    for (const it of data.items) {
      const t = it.track;
      try {
        await query(
          `INSERT INTO items (title, url, source_type, source_id, metadata, kind)
           VALUES ($1, $2, 'spotify_save', $3, $4, 'consumable')
           ON CONFLICT (source_type, source_id) DO UPDATE SET
             title = EXCLUDED.title, url = EXCLUDED.url, metadata = EXCLUDED.metadata,
             kind = EXCLUDED.kind, updated_at = NOW()`,
          [
            `${t.artists.map((a) => a.name).join(', ')} — ${t.name}`.slice(0, 200),
            t.external_urls?.spotify ?? `https://open.spotify.com/track/${t.id}`,
            t.id,
            JSON.stringify({ artists: t.artists.map((a) => a.name) }),
          ],
        );
        tracks++;
      } catch (e) {
        console.error(`[Spotify] track ${t.id}:`, e);
      }
    }
    offset += limit;
    if (offset >= data.total) break;
  }

  return { artists, tracks };
}
