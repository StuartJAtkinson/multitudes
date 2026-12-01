import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

import itemsRouter from './routes/items.js';
import categoriesRouter from './routes/categories.js';
import importRouter from './routes/import.js';
import exportRouter from './routes/export.js';
import facetsRouter from './routes/facets.js';
import entitiesRouter from './routes/entities.js';
import setupRouter from './routes/setup.js';
import oauthCallbacksRouter from './routes/oauth_callbacks.js';
import driftRouter from './routes/drift.js';
import timelineRouter from './routes/timeline.js';
import scraperRouter from './routes/scraper.js';
import exploreRouter from './routes/explore.js';
import { redirectOrigin } from './auth/oauth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const app = express();
const PORT = process.env.PORT || 3000;

// Lock CORS to the same validated origin used by OAuth redirects. Sharing the
// parser keeps the two controls in sync — a hostile / misconfigured UI_ORIGIN
// can't smuggle its way through one and not the other.
// ponytail: no credentials, no method/header wildcard — express's defaults
// are sufficient for this single-origin SPA. Add `credentials: true` only if
// the SPA starts sending cookies.
app.use(cors({
  origin: redirectOrigin(),
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
}));
// Raw-body parser for the Meta Horizon export, mounted BEFORE the JSON
// parser so the ZIP arrives as bytes (no base64 inflation, no 33% overhead
// on a file that can be hundreds of MB). Body-parser skips any request whose
// Content-Type doesn't match, so the JSON path still works for a caller that
// sends { content } or { contentBase64 } instead.
app.use('/api/import/meta_horizon', express.raw({
  type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
  limit: '512mb',
}));
// Bump the JSON body limit — Chrome bookmarks exports blow past the 100kb
// default (the import POST sends the parsed file inline).
app.use(express.json({ limit: '10mb' }));

// Request logging
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
  next();
});

// Routes
app.use('/api/items', itemsRouter);
app.use('/api/categories', categoriesRouter);
app.use('/api/import', importRouter);
app.use('/api/export', exportRouter);
app.use('/api/facets', facetsRouter);
app.use('/api/entities', entitiesRouter);
app.use('/api/setup', setupRouter);
app.use('/api/setup/oauth', oauthCallbacksRouter);
app.use('/api/drift', driftRouter);
app.use('/api/timeline', timelineRouter);
app.use('/api/scraper', scraperRouter);
app.use('/api/explore', exploreRouter);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Error handler
app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// Start server
// Bind 127.0.0.1 explicitly: on Windows, `app.listen(PORT)` defaults to the
// IPv6 wildcard `::` with IPV6_V6ONLY=1, so the Vite proxy on 127.0.0.1 gets
// ECONNREFUSED. Override with HOST=0.0.0.0 to expose on the LAN.
const HOST = process.env.HOST || '127.0.0.1';
app.listen(Number(PORT), HOST, () => {
  console.log(`Server running on http://${HOST}:${PORT}`);
});

export default app;
