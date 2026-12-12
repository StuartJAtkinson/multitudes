// routes/import.ts — import-action routes only.
//
// OAuth start/callback logic was moved to routes/oauth_callbacks.ts so tokens
// can persist into oauth_tokens instead of being base64'd into a redirect URL.
//
// POST /api/import/:source — run the configured source's connector. Each
// handler wraps the connector in runWithDrift() so the response includes
// { added, removed, unchanged, totalBefore, totalAfter, sampleRemoved } —
// the "did the upstream drop anything since last import" signal the user
// asked for in Phase 3 #4.

import { Router } from 'express';
import { importStars } from '../connectors/github.js';
import { importBookmarks } from '../connectors/chrome.js';
import { importBluesky } from '../connectors/bluesky.js';
import { importSubscriptions } from '../connectors/youtube.js';
import {
  importFacebook,
  importFacebookExport,
} from '../connectors/facebook.js';
import { importMastodon } from '../connectors/mastodon.js';
import { importReddit } from '../connectors/reddit.js';
import { importX } from '../connectors/x.js';
import { importSpotify } from '../connectors/spotify.js';
import { importYouTubeWatchLater } from '../connectors/youtube_watchlater.js';
import { importPocketCsv } from '../connectors/pocket.js';
import { importWallabagJson } from '../connectors/wallabag.js';
import { importOpml } from '../connectors/opml.js';
import { importMetaHorizon } from '../connectors/meta_horizon.js';
import { importFeed, importSubscribedFeeds } from '../connectors/rss.js';
import { importDiscordTranscripts } from '../connectors/discord.js';
import { runWithDrift } from '../ai/drift.js';

import path from 'path';
import fs from 'fs';
import os from 'os';

const router = Router();

router.post('/github', async (_req, res) => {
  try {
    const { result, drift } = await runWithDrift(['github_star'], () => importStars());
    res.json({ success: true, imported: result, drift, message: `Imported ${result} GitHub stars` });
  } catch (e) {
    console.error('GitHub import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/chrome', async (req, res) => {
  try {
    const bookmarks = req.body;
    if (!bookmarks?.roots) {
      return res.status(400).json({ error: 'Invalid bookmarks file format' });
    }
    const { result, drift } = await runWithDrift(['chrome_bookmark'], () => importBookmarks(bookmarks));
    res.json({ success: true, imported: result, drift, message: 'Imported Chrome bookmarks' });
  } catch (e) {
    console.error('Chrome import error:', e);
    res.status(500).json({ error: 'Failed to import Chrome bookmarks' });
  }
});

router.post('/bluesky', async (_req, res) => {
  try {
    const { result, drift } = await runWithDrift(['bluesky_follow'], () => importBluesky());
    res.json({ success: true, imported: result, drift, message: `Imported ${result} Bluesky follows` });
  } catch (e) {
    console.error('Bluesky import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/youtube/import', async (_req, res) => {
  try {
    const { result, drift } = await runWithDrift(['youtube_subscription'], () => importSubscriptions());
    res.json({ success: true, imported: result, drift, message: `Imported ${result} YouTube subscriptions` });
  } catch (e) {
    console.error('YouTube import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/facebook/upload', async (req, res) => {
  try {
    const exportData = req.body;
    if (!exportData) {
      return res.status(400).json({ error: 'Export data required' });
    }
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'facebook-import-'));
    const tempFile = path.join(tempDir, 'export.json');
    fs.writeFileSync(tempFile, JSON.stringify(exportData, null, 2));
    try {
      const { result, drift } = await runWithDrift(
        ['facebook_page', 'facebook_group'],
        () => importFacebookExport(tempFile),
      );
      res.json({
        success: true,
        imported: result.pagesImported + result.groupsImported,
        pagesImported: result.pagesImported,
        groupsImported: result.groupsImported,
        method: result.method,
        drift,
        message: `Imported ${result.pagesImported} pages and ${result.groupsImported} groups from Facebook export`,
      });
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('Facebook export import error:', msg);
    res.status(500).json({ error: 'Failed to import Facebook export', details: msg });
  }
});

// `/api/import/facebook` runs the API path (uses stored token from
// oauth_tokens; falls back to error if not configured).
router.post('/facebook', async (_req, res) => {
  try {
    const { result, drift } = await runWithDrift(
      ['facebook_page', 'facebook_group'],
      () => importFacebook(),
    );
    res.json({
      success: true,
      pagesImported: result.pagesImported,
      groupsImported: result.groupsImported,
      method: result.method,
      drift,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.startsWith('FALLBACK:')) {
      return res.status(200).json({
        success: false,
        fallback: true,
        message: 'Facebook API permissions not granted — upload your data export instead',
      });
    }
    console.error('Facebook import error:', msg);
    res.status(500).json({ error: msg });
  }
});

router.post('/mastodon', async (_req, res) => {
  try {
    const { result, drift } = await runWithDrift(
      ['mastodon_favourite', 'mastodon_follow'],
      () => importMastodon(),
    );
    res.json({ success: true, ...result, drift });
  } catch (e) {
    console.error('Mastodon import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/reddit', async (_req, res) => {
  try {
    const { result, drift } = await runWithDrift(
      ['reddit_subreddit', 'reddit_save'],
      () => importReddit(),
    );
    res.json({ success: true, ...result, drift });
  } catch (e) {
    console.error('Reddit import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/x', async (_req, res) => {
  try {
    const { result, drift } = await runWithDrift(
      ['x_bookmark', 'x_like', 'x_follow'],
      () => importX(),
    );
    res.json({ success: true, ...result, drift });
  } catch (e) {
    console.error('X import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/spotify', async (_req, res) => {
  try {
    const { result, drift } = await runWithDrift(
      ['spotify_artist', 'spotify_save'],
      () => importSpotify(),
    );
    res.json({ success: true, ...result, drift });
  } catch (e) {
    console.error('Spotify import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/youtube_watchlater/import', async (_req, res) => {
  try {
    const { result, drift } = await runWithDrift(['youtube_watchlater'], () => importYouTubeWatchLater());
    res.json({ success: true, ...result, drift });
  } catch (e) {
    console.error('YouTube Watch Later import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

// Pocket / Wallabag / OPML are file-upload-only — no live API. Caller POSTs
// { content: "..." } with the raw export text. Same shape as the Chrome
// upload path; the body limit (10mb) is set in server/src/index.ts.
router.post('/pocket', async (req, res) => {
  try {
    const content = typeof req.body?.content === 'string' ? req.body.content : null;
    if (!content) return res.status(400).json({ error: 'Expected { content: "..." } with the Pocket CSV text' });
    const { result, drift } = await runWithDrift(['pocket_save'], () => importPocketCsv(content));
    res.json({
      success: true,
      imported: result.items,
      skippedDeleted: result.skippedDeleted,
      drift,
      message: `Imported ${result.items} Pocket saves (skipped ${result.skippedDeleted} deleted)`,
    });
  } catch (e) {
    console.error('Pocket import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/wallabag', async (req, res) => {
  try {
    const content = typeof req.body?.content === 'string' ? req.body.content : null;
    if (!content) return res.status(400).json({ error: 'Expected { content: "..." } with the Wallabag JSON text' });
    const { result, drift } = await runWithDrift(['wallabag_entry', 'wallabag_star'], () => importWallabagJson(content));
    res.json({
      success: true,
      imported: result.items,
      stars: result.stars,
      drift,
      message: `Imported ${result.items} Wallabag entries (${result.stars} starred)`,
    });
  } catch (e) {
    console.error('Wallabag import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/opml', async (req, res) => {
  try {
    const content = typeof req.body?.content === 'string' ? req.body.content : null;
    if (!content) return res.status(400).json({ error: 'Expected { content: "..." } with the OPML XML text' });
    const { result, drift } = await runWithDrift(['opml_subscription'], () => importOpml(content));
    res.json({
      success: true,
      imported: result.items,
      categories: result.categories,
      drift,
      message: `Imported ${result.items} OPML subscriptions across ${result.categories} folders`,
    });
  } catch (e) {
    console.error('OPML import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/meta_horizon', async (req, res) => {
  try {
    // Three accepted shapes, in order of preference:
    //   1. raw bytes (the ZIP) — Content-Type: application/zip, parsed by the
    //      raw body parser mounted in index.ts. No base64 inflation.
    //   2. { contentBase64 } — same bytes, base64'd (small enough to fit JSON).
    //   3. { content } — the JSON text of an already-extracted export.
    let buf: Buffer | null = null;
    const body = req.body as unknown;
    if (Buffer.isBuffer(body)) {
      buf = body;
    } else if (body && typeof body === 'object') {
      const o = body as { content?: unknown; contentBase64?: unknown };
      if (typeof o.contentBase64 === 'string') buf = Buffer.from(o.contentBase64, 'base64');
      else if (typeof o.content === 'string') buf = Buffer.from(o.content, 'utf8');
    }
    if (!buf || buf.length === 0) {
      return res.status(400).json({
        error: 'Expected the Meta export: the ZIP itself (application/zip), { contentBase64 }, or { content } with the JSON text',
      });
    }

    const { result, drift } = await runWithDrift(
      ['meta_horizon_friend', 'meta_horizon_avatar', 'meta_horizon_world_saved', 'meta_horizon_world_visited'],
      () => importMetaHorizon(buf!),
    );
    const imported = result.friends + result.avatars + result.worldsSaved + result.worldsVisited;
    res.json({
      success: true,
      imported,
      friends: result.friends,
      avatars: result.avatars,
      worldsSaved: result.worldsSaved,
      worldsVisited: result.worldsVisited,
      profile: result.profile,
      ignoredFiles: result.ignoredFiles,
      parseErrors: result.parseErrors,
      drift,
      message: `Imported ${imported} Meta Horizon items (${result.friends} friends, ${result.avatars} avatars, ${result.worldsSaved} worlds saved, ${result.worldsVisited} worlds visited)`,
    });
  } catch (e) {
    console.error('Meta Horizon import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

// RSS/Atom feeds. Without a url, fetches every feed recorded by an OPML
// import — the OPML importer stores the subscriptions, this reads them.
router.post('/rss', async (req, res) => {
  try {
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : null;
    if (url) {
      if (!/^https?:/i.test(url)) {
        return res.status(400).json({ error: 'Expected an http(s) feed url' });
      }
      const { result, drift } = await runWithDrift(['rss_entry'], () => importFeed(url), 'rss');
      return res.json({ success: true, imported: result.items, feed: result.feed, drift });
    }

    const { result, drift } = await runWithDrift(['rss_entry'], () => importSubscribedFeeds(), 'rss');
    res.json({
      success: true,
      imported: result.items,
      feeds: result.feeds,
      failed: result.failed,
      drift,
      message: `Fetched ${result.feeds} feeds, ${result.items} entries (${result.failed.length} failed)`,
    });
  } catch (e) {
    console.error('RSS import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

// A recorded Discord voice session — the master.json produced by the
// discord-transcriber pipeline (one entry per spoken segment).
router.post('/discord', async (req, res) => {
  try {
    const content = typeof req.body?.content === 'string' ? req.body.content : null;
    if (!content) {
      return res.status(400).json({ error: 'Expected { content: "..." } with the master.json text' });
    }
    const { result, drift } = await runWithDrift(['discord_transcript'], () => importDiscordTranscripts(content));
    res.json({
      success: true,
      imported: result.items,
      session: result.session,
      speakers: result.speakers,
      startedAt: result.startedAt,
      drift,
      message: `Imported ${result.items} transcript segments from ${result.session}`,
    });
  } catch (e) {
    console.error('Discord import error:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

export default router;
