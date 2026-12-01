// routes/explore.ts — the foreground explorer's HTTP surface.
//
//   POST /api/explore/open      { url }                → open a visible tab
//   POST /api/explore/inspect   { pageId }             → read the page
//   POST /api/explore/flag      { pageId?, platform, url, identityInfo, notes }
//   POST /api/explore/close     { pageId }
//   GET  /api/explore/surveys                          → the survey so far
//
// The explorer never submits anything, never types into a page, and reads
// cookie/localStorage NAMES only.

import { Router } from 'express';
import {
  openPage,
  closePage,
  inspectPage,
  saveSurvey,
  listSurveys,
  listOpenPages,
} from '../scraper/explore.js';

const router = Router();

router.post('/open', async (req, res) => {
  try {
    const url = typeof req.body?.url === 'string' ? req.body.url : '';
    if (!/^https?:\/\//i.test(url)) {
      return res.status(400).json({ error: 'Expected an http(s) URL' });
    }
    const page = await openPage(url);
    res.json({ ...page, message: 'Window opened — log in, then call /inspect.' });
  } catch (e) {
    console.error('[explore/open]:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/inspect', async (req, res) => {
  try {
    const pageId = typeof req.body?.pageId === 'string' ? req.body.pageId : '';
    const report = await inspectPage(pageId);
    if (!report) {
      return res.status(404).json({ error: 'No such page — open one first, or it was closed.' });
    }
    res.json(report);
  } catch (e) {
    console.error('[explore/inspect]:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/flag', async (req, res) => {
  try {
    const {
      pageId,
      platform,
      url,
      identityInfo,
      signals,
      dataLayers,
      notes,
      title,
    } = req.body ?? {};

    if (typeof platform !== 'string' || !platform) {
      return res.status(400).json({ error: 'Expected { platform: "<name>" }' });
    }

    // If a page is still open, take the URL and signals from the live page so
    // the survey records what was actually seen.
    let resolvedUrl = typeof url === 'string' ? url : '';
    let resolvedTitle = typeof title === 'string' ? title : null;
    let resolvedSignals = Array.isArray(signals) ? signals : [];
    let resolvedLayers = Array.isArray(dataLayers) ? dataLayers : [];

    if (typeof pageId === 'string' && pageId) {
      const report = await inspectPage(pageId);
      if (report) {
        resolvedUrl = resolvedUrl || report.url;
        resolvedTitle = resolvedTitle ?? report.title;
        if (resolvedSignals.length === 0) resolvedSignals = report.signals;
        if (resolvedLayers.length === 0) resolvedLayers = report.dataLayers;
      }
    }

    if (!resolvedUrl) {
      return res.status(400).json({ error: 'Expected { url } or an open { pageId }' });
    }

    const verdict =
      identityInfo === true ? true : identityInfo === false ? false : null;

    await saveSurvey({
      platform,
      url: resolvedUrl,
      title: resolvedTitle,
      identityInfo: verdict,
      signals: resolvedSignals,
      dataLayers: resolvedLayers,
      notes: typeof notes === 'string' ? notes : null,
    });

    res.json({ success: true, platform, url: resolvedUrl, identityInfo: verdict });
  } catch (e) {
    console.error('[explore/flag]:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/close', async (req, res) => {
  try {
    const pageId = typeof req.body?.pageId === 'string' ? req.body.pageId : '';
    const closed = await closePage(pageId);
    res.json({ success: closed });
  } catch (e) {
    console.error('[explore/close]:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.get('/surveys', async (_req, res) => {
  try {
    res.json({ surveys: await listSurveys() });
  } catch (e) {
    console.error('[explore/surveys]:', e);
    res.status(500).json({ error: (e as Error).message });
  }
});

router.get('/pages', (_req, res) => {
  res.json({ pages: listOpenPages() });
});

export default router;
