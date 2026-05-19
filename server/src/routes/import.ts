import { Router } from 'express';
import { importStars, getRateLimitStatus } from '../connectors/github.js';
import { importBookmarks, parseBookmarksFile } from '../connectors/chrome.js';

const router = Router();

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

export default router;
