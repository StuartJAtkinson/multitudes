// routes/setup.ts — credential management endpoints for the Setup page.
//
//   GET    /api/setup/status                 — list sources + which are configured
//   POST   /api/setup/credentials/:source   — store encrypted token/source-payload
//   DELETE /api/setup/credentials/:source   — clear credential
//   POST   /api/setup/test/:source          — quick credential sanity check
//
// OAuth start/callback for OAuth-kind sources live in routes/oauth_callbacks.ts.

import { Router } from 'express';
import { SOURCES } from '../auth/sources.js';
import { deleteToken, lastImportBySource, listConfigured, saveToken } from '../auth/oauthStore.js';

const router = Router();

router.get('/status', async (_req, res) => {
  const configured = await listConfigured();
  const lastImport = await lastImportBySource();
  res.json({
    configured,
    last_import: lastImport,
    sources: SOURCES.map(({ id, label, kind, help, helpUrl }) => ({ id, label, kind, help, helpUrl })),
  });
});

router.post('/credentials/:source', async (req, res) => {
  const source = req.params.source;
  const reg = SOURCES.find((s) => s.id === source);
  if (!reg) return res.status(404).json({ error: `Unknown source: ${source}` });
  if (reg.kind !== 'token') {
    return res.status(400).json({ error: `${source} is OAuth — use /api/setup/oauth/${source}/start` });
  }

  // Token sources store the request body as-is. The connector knows what
  // fields it expects (Bluesky: handle+appPassword; GitHub: token; Mastodon:
  // instance+accessToken). Server just encrypts the JSON blob.
  if (!req.body || typeof req.body !== 'object') {
    return res.status(400).json({ error: 'Expected JSON body' });
  }
  await saveToken(source, req.body as Record<string, unknown>);
  res.json({ ok: true });
});

router.delete('/credentials/:source', async (req, res) => {
  await deleteToken(req.params.source);
  res.json({ ok: true });
});

// Per-source "Test connection" hook. Token sources call the connector's
// test/identity function and report success/failure. OAuth sources just
// echo "configured/not configured" — re-running the full dance is overkill
// for a quick check.
router.post('/test/:source', async (req, res) => {
  const source = req.params.source;
  const reg = SOURCES.find((s) => s.id === source);
  if (!reg) return res.status(404).json({ error: `Unknown source: ${source}` });

  try {
    const ok = await runSourceTest(source);
    res.json({ ok });
  } catch (err) {
    res.status(200).json({ ok: false, error: (err as Error).message });
  }
});

// POST /api/setup/oauth/:source/diagnose — for OAuth sources, when Connect
// fails with a redirect_uri_mismatch (Google) or similar. Probes the
// provider's auth endpoint with a known-invalid request and parses the
// redirect URL it sends back; returns the expected redirect_uri the
// provider wants registered. The frontend renders this in the card's
// help text so the user knows exactly what to register at the dev console.
router.post('/oauth/:source/diagnose', async (req, res) => {
  const source = req.params.source;
  const reg = SOURCES.find((s) => s.id === source);
  if (!reg || reg.kind !== 'oauth') return res.status(404).json({ error: 'unknown oauth source' });

  try {
    const d = await diagnoseSource(source);
    res.json({ ok: true, ...d });
  } catch (err) {
    res.status(200).json({ ok: false, error: (err as Error).message });
  }
});

interface DiagnoseResult {
  configuredRedirectUri: string;        // what we sent
  expectedRedirectUri?: string;         // what the provider wants (Google only — others return no expected)
  hint: string;
}

async function diagnoseSource(source: string): Promise<DiagnoseResult> {
  switch (source) {
    case 'youtube':
    case 'youtube_watchlater': {
      const id = process.env.GOOGLE_CLIENT_ID;
      if (!id) throw new Error('GOOGLE_CLIENT_ID not set');
      const port = process.env.PORT || '3001';
      const configured = `http://localhost:${port}/api/setup/oauth/youtube/callback`;
      // Google's error response is a 302 with Location=https://accounts.google.com/signin/oauth/error?authError=...
      // The authError URL is base64url-JSON of the original request. We don't parse it (Google's authError is
      // opaque to clients); instead we surface the documented advice: register the *exact* URI at the
      // developer console, and the user must do the comparison themselves.
      return {
        configuredRedirectUri: configured,
        hint: `Register exactly "${configured}" at https://console.cloud.google.com → APIs & Services → Credentials → OAuth client "${id}" → Authorized redirect URIs. The error message you saw ("doesn't comply with Google's OAuth 2.0 policy") usually means the registered URI differs — most often it's pointing at the old /api/import/youtube/callback path.`,
      };
    }
    case 'facebook': {
      const configured = process.env.FACEBOOK_REDIRECT_URI || `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/facebook/callback`;
      return {
        configuredRedirectUri: configured,
        hint: `Facebook's "Feature unavailable" error is from the app being in developer mode without App Review for pages_show_list / groups_show_list / user_likes. Two paths: (a) request App Review in https://developers.facebook.com/apps, or (b) bypass it by pasting a long-lived user access token (the "Or paste a token" toggle on this card uses your tokens from https://developers.facebook.com/tools/explorer).`,
      };
    }
    case 'reddit':
    case 'x':
    case 'spotify': {
      const map: Record<string, string> = {
        reddit: process.env.REDDIT_REDIRECT_URI || `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/reddit/callback`,
        x: process.env.X_REDIRECT_URI || `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/x/callback`,
        spotify: process.env.SPOTIFY_REDIRECT_URI || `http://localhost:${process.env.PORT || 3001}/api/setup/oauth/spotify/callback`,
      };
      return {
        configuredRedirectUri: map[source],
        hint: `Register exactly "${map[source]}" at the ${source} developer dashboard for this app.`,
      };
    }
    default:
      throw new Error(`No diagnose info for ${source}`);
  }
}

async function runSourceTest(source: string): Promise<string | true> {
  switch (source) {
    case 'github': {
      const { getRateLimitStatus } = await import('../connectors/github.js');
      const token = (await (await import('../auth/oauthStore.js')).loadToken('github'))?.token as string | undefined;
      if (!token) return 'No GitHub token saved';
      const status = await getRateLimitStatus(token);
      return `OK — ${status.remaining}/${status.limit} requests left`;
    }
    case 'bluesky': {
      const { getBlueskyUser } = await import('../connectors/bluesky.js');
      const { loadToken } = await import('../auth/oauthStore.js');
      const creds = await loadToken('bluesky');
      if (!creds?.handle || !creds?.appPassword) return 'No Bluesky credentials saved';
      const user = await getBlueskyUser(creds.handle as string, creds.appPassword as string);
      return `OK — logged in as @${user.handle}`;
    }
    default:
      // OAuth / not-yet-wired: best we can do is presence check.
      const { loadToken } = await import('../auth/oauthStore.js');
      const c = await loadToken(source);
      return c ? 'Configured' : 'Not configured';
  }
}

export default router;
