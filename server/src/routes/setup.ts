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
