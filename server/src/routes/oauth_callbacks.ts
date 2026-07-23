// routes/oauth_callbacks.ts — unified OAuth start + callback for all sources.
//
// Why not in import.ts: tokens now persist in `oauth_tokens` (encrypted) and
// must NEVER appear in the redirect URL. The original /api/import/{youtube,
// facebook}/callback put base64 tokens in `?tokens=` query params — that path
// is replaced here.

import { Router } from 'express';
import { mintState, consumeState, redirectOrigin } from '../auth/oauth.js';
import { saveToken } from '../auth/oauthStore.js';
import { findSource, SOURCES } from '../auth/sources.js';

const router = Router();

router.get('/:source/start', (req, res) => {
  const source = req.params.source;
  const reg = findSource(source);
  if (!reg) return res.status(404).json({ error: `Unknown source: ${source}` });
  if (reg.kind !== 'oauth') {
    return res.status(400).json({ error: `${source} is a token source — POST credentials instead` });
  }

  const state = mintState(source);
  void (async () => {
    try {
      const authUrl = await buildAuthUrl(source, state);
      res.json({ authUrl });
    } catch (e) {
      res.status(503).json({ error: (e as Error).message, fallback: true });
    }
  })();
});

router.get('/:source/callback', async (req, res) => {
  const source = req.params.source;
  const reg = findSource(source);
  if (!reg || reg.kind !== 'oauth') {
    return res.redirect(`${redirectOrigin()}/?error=unknown_source`);
  }

  // CSRF: route the state mint -> consume via the in-process pending map so we
  // know the request actually originated from /start. Refuses if state was
  // minted by a different source or has expired.
  const sourceFromState = consumeState(req.query.state as string | undefined);
  if (!sourceFromState || sourceFromState !== source) {
    return res.redirect(`${redirectOrigin()}/?error=${source}_invalid_state`);
  }

  if (req.query.error) {
    return res.redirect(`${redirectOrigin()}/?error=${source}_auth_failed`);
  }
  const code = req.query.code as string | undefined;
  if (!code) {
    return res.redirect(`${redirectOrigin()}/?error=${source}_missing_code`);
  }

  try {
    const tokenPayload = await exchangeForSource(source, code);
    await saveToken(source, tokenPayload);
    return res.redirect(`${redirectOrigin()}/?${source}=connected`);
  } catch (e) {
    console.error(`[OAuth ${source}] callback failed:`, e);
    return res.redirect(`${redirectOrigin()}/?error=${source}_exchange_failed`);
  }
});

async function buildAuthUrl(source: string, state: string): Promise<string> {
  switch (source) {
    case 'youtube':
    case 'youtube_watchlater': {
      // youtube.ts exports getAuthUrl(state) — we route both ids through it;
      // the callback stores under whichever source id was used to start.
      const { getAuthUrl } = await import('../connectors/youtube.js');
      return getAuthUrl(state);
    }
    case 'facebook': {
      const { getFacebookAuthUrl } = await import('../connectors/facebook.js');
      return getFacebookAuthUrl(state);
    }
    case 'reddit':
      return buildRedditAuthUrl(state);
    case 'x':
      return buildXAuthUrl(state); // PKCE-friendly; signature separate for now
    case 'spotify':
      return buildSpotifyAuthUrl(state);
    default:
      throw new Error(`No auth-URL builder for ${source}`);
  }
}

async function exchangeForSource(source: string, code: string): Promise<Record<string, unknown>> {
  switch (source) {
    case 'youtube':
    case 'youtube_watchlater': {
      const { exchangeCode } = await import('../connectors/youtube.js');
      return exchangeCode(code);
    }
    case 'facebook': {
      const { exchangeFacebookCode } = await import('../connectors/facebook.js');
      return exchangeFacebookCode(code);
    }
    case 'reddit':
      return exchangeRedditCode(code);
    case 'x':
      return exchangeXCode(code);
    case 'spotify':
      return exchangeSpotifyCode(code);
    default:
      throw new Error(`No code-exchange for ${source}`);
  }
}

// ── Reddit / X / Spotify auth builders and exchanges ────────────────────────
// Stub for now: env-var-gated, returns 503 until app credentials are set so
// the SetupView can surface "Set X_CLIENT_ID in .env to enable". Filled in by
// the corresponding connectors in task #47.

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} not configured — set in .env to enable ${name.split('_')[0].toLowerCase()}`);
  return v;
}

function buildRedditAuthUrl(state: string): string {
  const clientId = requireEnv('REDDIT_CLIENT_ID');
  const redirect = process.env.REDDIT_REDIRECT_URI ||
    `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/reddit/callback`;
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    state,
    redirect_uri: redirect,
    duration: 'permanent',
    scope: 'identity,read,subscribe,save',
  });
  return `https://www.reddit.com/api/v1/authorize?${params}`;
}

async function exchangeRedditCode(code: string): Promise<Record<string, unknown>> {
  const clientId = requireEnv('REDDIT_CLIENT_ID');
  const clientSecret = requireEnv('REDDIT_CLIENT_SECRET');
  const redirect = process.env.REDDIT_REDIRECT_URI ||
    `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/reddit/callback`;
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const tokenRes = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect }),
  });
  if (!tokenRes.ok) throw new Error(`Reddit token exchange failed: ${tokenRes.status}`);
  return tokenRes.json() as Promise<Record<string, unknown>>;
}

function buildXAuthUrl(state: string): string {
  const clientId = requireEnv('X_CLIENT_ID');
  const redirect = process.env.X_REDIRECT_URI ||
    `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/x/callback`;
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    scope: 'tweet.read bookmark.read follows.read like.read',
    state,
    code_challenge: 'challenge', // PKCE: supply real verifier when this connector is wired
    code_challenge_method: 'plain',
  });
  return `https://x.com/i/api/2/oauth2/authorize?${params}`;
}

async function exchangeXCode(code: string): Promise<Record<string, unknown>> {
  const clientId = requireEnv('X_CLIENT_ID');
  const clientSecret = requireEnv('X_CLIENT_SECRET');
  const redirect = process.env.X_REDIRECT_URI ||
    `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/x/callback`;
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const tokenRes = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirect,
      client_id: clientId,
      // code_verifier goes here when PKCE is fully wired
    }),
  });
  if (!tokenRes.ok) throw new Error(`X token exchange failed: ${tokenRes.status}`);
  return tokenRes.json() as Promise<Record<string, unknown>>;
}

function buildSpotifyAuthUrl(state: string): string {
  const clientId = requireEnv('SPOTIFY_CLIENT_ID');
  const redirect = process.env.SPOTIFY_REDIRECT_URI ||
    `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/spotify/callback`;
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirect,
    state,
    scope: 'user-follow-read user-library-read',
  });
  return `https://accounts.spotify.com/authorize?${params}`;
}

async function exchangeSpotifyCode(code: string): Promise<Record<string, unknown>> {
  const clientId = requireEnv('SPOTIFY_CLIENT_ID');
  const clientSecret = requireEnv('SPOTIFY_CLIENT_SECRET');
  const redirect = process.env.SPOTIFY_REDIRECT_URI ||
    `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/spotify/callback`;
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Authorization': `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect }),
  });
  if (!tokenRes.ok) throw new Error(`Spotify token exchange failed: ${tokenRes.status}`);
  return tokenRes.json() as Promise<Record<string, unknown>>;
}

// Re-export a meaningful filter so dead-source routes are never mounted.
export const OAUTH_SOURCES = SOURCES.filter((s) => s.kind === 'oauth').map((s) => s.id);

export default router;
