import { Router } from 'express';
import { importStars, getRateLimitStatus } from '../connectors/github.js';
import { importBookmarks, parseBookmarksFile } from '../connectors/chrome.js';
import { importBluesky } from '../connectors/bluesky.js';
import { getAuthUrl, exchangeCode, importSubscriptions, getQuotaStatus } from '../connectors/youtube.js';
import { getFacebookAuthUrl, exchangeFacebookCode, importFacebook, importFacebookExport } from '../connectors/facebook.js';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import os from 'os';

const router = Router();

// Store for pending OAuth states (in production, use session/Redis)
const pendingOAuth = new Map<string, { timestamp: number }>();

// Where the SPA is served from in dev. The OAuth callback lives on the API
// (:3001) — after we exchange the code, redirect back to the SPA so the
// browser can render the success state instead of getting "Cannot GET /"
// from Express (which has no fallback for /).
const UI_ORIGIN = process.env.UI_ORIGIN || 'http://localhost:5173';

// POST /api/import/github - Import GitHub stars
router.post('/github', async (req, res) => {
  try {
    const { token } = req.body;
    
    if (!token) {
      return res.status(400).json({ error: 'GitHub token required' });
    }
    
    console.log('Starting GitHub stars import...');
    const imported = await importStars(token);
    
    res.json({
      success: true,
      imported,
      message: `Imported ${imported} GitHub stars`,
    });
  } catch (error) {
    console.error('GitHub import error:', error);
    res.status(500).json({ error: 'Failed to import GitHub stars' });
  }
});

// GET /api/rate-limit - Get GitHub API rate limit status
router.get('/rate-limit', async (req, res) => {
  try {
    const token = req.query.token as string;
    
    if (!token) {
      return res.status(400).json({ error: 'GitHub token required' });
    }
    
    const status = await getRateLimitStatus(token);
    res.json(status);
  } catch (error) {
    console.error('Rate limit check error:', error);
    res.status(500).json({ error: 'Failed to check rate limit' });
  }
});

// POST /api/import/chrome - Import Chrome bookmarks
router.post('/chrome', async (req, res) => {
  try {
    const bookmarks = req.body;
    
    if (!bookmarks || !bookmarks.roots) {
      return res.status(400).json({ error: 'Invalid bookmarks file format' });
    }
    
    console.log('Starting Chrome bookmarks import...');
    const imported = await importBookmarks(bookmarks);
    
    res.json({
      success: true,
      imported,
      message: `Imported Chrome bookmarks`,
    });
  } catch (error) {
    console.error('Chrome import error:', error);
    res.status(500).json({ error: 'Failed to import Chrome bookmarks' });
  }
});

// POST /api/import/bluesky - Import Bluesky follows
router.post('/bluesky', async (req, res) => {
  try {
    const { handle, appPassword } = req.body;
    
    if (!handle || !appPassword) {
      return res.status(400).json({ error: 'Bluesky handle and app password required' });
    }
    
    console.log(`Starting Bluesky follows import for ${handle}...`);
    const imported = await importBluesky(handle, appPassword);
    
    res.json({
      success: true,
      imported,
      message: `Imported ${imported} Bluesky follows`,
    });
  } catch (error) {
    console.error('Bluesky import error:', error);
    res.status(500).json({ error: 'Failed to import Bluesky follows' });
  }
});

// GET /api/import/youtube/start - Initiate OAuth
router.get('/youtube/start', (req, res) => {
  const state = crypto.randomUUID();
  pendingOAuth.set(state, { timestamp: Date.now() });
  
  // Clean up old states (older than 10 minutes)
  const tenMinutesAgo = Date.now() - 600000;
  for (const [key, value] of pendingOAuth) {
    if (value.timestamp < tenMinutesAgo) {
      pendingOAuth.delete(key);
    }
  }
  
  try {
    const authUrl = getAuthUrl(state);
    res.json({ authUrl });
  } catch (error) {
    console.error('YouTube OAuth start error:', error);
    res.status(500).json({ error: 'Failed to generate YouTube auth URL' });
  }
});

// GET /api/import/youtube/callback - Handle OAuth redirect
router.get('/youtube/callback', async (req, res) => {
  const { code, state, error: oauthError } = req.query;
  
  if (oauthError) {
    console.error('YouTube OAuth error:', oauthError);
    return res.redirect(`${UI_ORIGIN}/?error=youtube_auth_failed&details=${oauthError}`);
  }

  if (!code || !state) {
    return res.redirect(`${UI_ORIGIN}/?error=youtube_missing_params`);
  }
  
  // Verify state exists
  if (!pendingOAuth.has(state as string)) {
    return res.redirect('/?error=youtube_invalid_state');
  }
  
  pendingOAuth.delete(state as string);
  
  try {
    const tokens = await exchangeCode(code as string);
    
    // Store tokens (in production, associate with user)
    // For now, encode tokens in redirect URL (insecure for production)
    const tokenData = Buffer.from(JSON.stringify(tokens)).toString('base64');
    
    console.log('YouTube OAuth successful');
    res.redirect(`${UI_ORIGIN}/?youtube=connected&tokens=${tokenData}`);
  } catch (error) {
    console.error('YouTube OAuth error:', error);
    res.redirect(`${UI_ORIGIN}/?error=youtube_oauth_failed`);
  }
});

// POST /api/import/youtube/import - Import subscriptions
router.post('/youtube/import', async (req, res) => {
  try {
    const { refreshToken } = req.body;
    
    if (!refreshToken) {
      return res.status(400).json({ error: 'Refresh token required' });
    }
    
    console.log('Starting YouTube subscriptions import...');
    const imported = await importSubscriptions(refreshToken);
    
    res.json({
      success: true,
      imported,
      message: `Imported ${imported} YouTube subscriptions`,
    });
  } catch (error) {
    console.error('YouTube import error:', error);
    res.status(500).json({ error: 'Failed to import YouTube subscriptions' });
  }
});

// GET /api/import/youtube/status - Check quota status
router.get('/youtube/status', async (req, res) => {
  try {
    const refreshToken = req.query.refreshToken as string;
    
    if (!refreshToken) {
      return res.status(400).json({ error: 'Refresh token required' });
    }
    
    const status = await getQuotaStatus(refreshToken);
    res.json(status);
  } catch (error) {
    console.error('YouTube status check error:', error);
    res.status(500).json({ error: 'Failed to check YouTube quota status' });
  }
});

// GET /api/import/facebook/start - Initiate OAuth
router.get('/facebook/start', (req, res) => {
  const state = crypto.randomUUID();
  pendingOAuth.set(state, { timestamp: Date.now() });
  
  // Clean up old states (older than 10 minutes)
  const tenMinutesAgo = Date.now() - 600000;
  for (const [key, value] of pendingOAuth) {
    if (value.timestamp < tenMinutesAgo) {
      pendingOAuth.delete(key);
    }
  }
  
  try {
    const authUrl = getFacebookAuthUrl(state);
    res.json({ authUrl });
  } catch (error: any) {
    console.error('Facebook OAuth start error:', error.message);
    if (error.message.includes('not configured')) {
      return res.status(503).json({ 
        error: 'Facebook OAuth not configured',
        fallback: true,
        message: 'Facebook API credentials not set. Please use the export upload option instead.'
      });
    }
    res.status(500).json({ error: 'Failed to generate Facebook auth URL' });
  }
});

// GET /api/import/facebook/callback - Handle OAuth redirect
router.get('/facebook/callback', async (req, res) => {
  const { code, state, error: oauthError } = req.query;
  
  if (oauthError) {
    console.error('Facebook OAuth error:', oauthError);
    return res.redirect(`${UI_ORIGIN}/?error=facebook_auth_failed&details=${oauthError}`);
  }

  if (!code || !state) {
    return res.redirect(`${UI_ORIGIN}/?error=facebook_missing_params`);
  }
  
  // Verify state exists
  if (!pendingOAuth.has(state as string)) {
    return res.redirect('/?error=facebook_invalid_state');
  }
  
  pendingOAuth.delete(state as string);
  
  try {
    console.log('Exchanging Facebook OAuth code...');
    const tokens = await exchangeFacebookCode(code as string);
    
    // Try to import via API (will likely fail with permission error)
    console.log('Attempting Facebook API import...');
    const result = await importFacebook(tokens.accessToken);
    
    // If successful, redirect with success
    const resultData = Buffer.from(JSON.stringify(result)).toString('base64');
    res.redirect(`${UI_ORIGIN}/?facebook=imported&result=${resultData}`);
  } catch (error: any) {
    console.error('Facebook import error:', error.message);

    // Check if this is a fallback error (API permissions not granted)
    if (error.message.includes('FALLBACK:')) {
      const fallbackMessage = encodeURIComponent(error.message);
      return res.redirect(`${UI_ORIGIN}/?error=facebook_api_blocked&fallback=true&message=${fallbackMessage}`);
    }

    res.redirect(`${UI_ORIGIN}/?error=facebook_import_failed`);
  }
});

// POST /api/import/facebook/upload - Upload Facebook export
router.post('/facebook/upload', async (req, res) => {
  try {
    const exportData = req.body;
    
    if (!exportData) {
      return res.status(400).json({ error: 'Export data required' });
    }
    
    // Write export data to temp file for parsing
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'facebook-import-'));
    const tempFile = path.join(tempDir, 'export.json');
    
    fs.writeFileSync(tempFile, JSON.stringify(exportData, null, 2));
    
    console.log('Starting Facebook export import from temp file...');
    const result = await importFacebookExport(tempFile);
    
    // Clean up temp file
    fs.rmSync(tempDir, { recursive: true, force: true });
    
    res.json({
      success: true,
      imported: result.pagesImported + result.groupsImported,
      pagesImported: result.pagesImported,
      groupsImported: result.groupsImported,
      method: result.method,
      message: `Imported ${result.pagesImported} pages and ${result.groupsImported} groups from Facebook export`,
    });
  } catch (error: any) {
    console.error('Facebook export import error:', error);
    res.status(500).json({ 
      error: 'Failed to import Facebook export',
      details: error.message
    });
  }
});

export default router;
