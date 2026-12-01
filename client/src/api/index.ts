import type { Item, Category, CreateItemInput, UpdateItemInput, CreateCategoryInput, ListParams, ApiResponse } from '../types';

// Direct API base — skips Vite's dev proxy. The server has `cors()` enabled,
// so the browser happily hits http://localhost:3001 from the dev UI at :5173.
// Override at build time with VITE_API_BASE if you need a different target.
const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? 'http://localhost:3001/api';

// Generic fetch wrapper with error handling
async function fetchApi<T>(endpoint: string, options?: RequestInit): Promise<ApiResponse<T>> {
  try {
    const response = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options?.headers,
      },
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      return {
        error: errorData.error || `HTTP ${response.status}`,
        details: errorData.details,
      };
    }

    const data = await response.json();
    return { data };
  } catch (err) {
    console.error(`API Error [${endpoint}]:`, err);
    return {
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

// ==================
// Items API
// ==================

/**
 * Fetch all items with optional filtering
 */
export async function getItems(params?: ListParams): Promise<ApiResponse<Item[]>> {
  const queryParams = new URLSearchParams();
  if (params?.sourceType) queryParams.set('sourceType', params.sourceType);
  if (params?.categoryId) queryParams.set('categoryId', params.categoryId);
  if (params?.limit) queryParams.set('limit', String(params.limit));
  if (params?.offset) queryParams.set('offset', String(params.offset));
  
  const queryString = queryParams.toString();
  const endpoint = queryString ? `/items?${queryString}` : '/items';
  return fetchApi<Item[]>(endpoint);
}

/**
 * Fetch a single item by ID
 */
export async function getItem(id: string): Promise<ApiResponse<Item>> {
  return fetchApi<Item>(`/items/${id}`);
}

/**
 * Create a new item
 */
export async function createItem(input: CreateItemInput): Promise<ApiResponse<Item>> {
  return fetchApi<Item>('/items', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/**
 * Update an existing item
 */
export async function updateItem(id: string, input: UpdateItemInput): Promise<ApiResponse<Item>> {
  return fetchApi<Item>(`/items/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

/**
 * Delete an item
 */
export async function deleteItem(id: string): Promise<ApiResponse<{ success: boolean }>> {
  return fetchApi<{ success: boolean }>(`/items/${id}`, {
    method: 'DELETE',
  });
}

/**
 * Clear every item in the database. Server returns the row count deleted.
 * `items.entity_id` is ON DELETE SET NULL, so entity rows survive but lose
 * their item links; re-running db:backfill restores them.
 */
export async function clearItems(): Promise<ApiResponse<{ success: boolean; deleted: number }>> {
  return fetchApi<{ success: boolean; deleted: number }>('/items', {
    method: 'DELETE',
  });
}

// ==================
// Categories API
// ==================

/**
 * Fetch all categories
 */
export async function getCategories(): Promise<ApiResponse<Category[]>> {
  return fetchApi<Category[]>('/categories');
}

/**
 * Fetch a single category by ID
 */
export async function getCategory(id: string): Promise<ApiResponse<Category>> {
  return fetchApi<Category>(`/categories/${id}`);
}

/**
 * Create a new category
 */
export async function createCategory(input: CreateCategoryInput): Promise<ApiResponse<Category>> {
  return fetchApi<Category>('/categories', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/**
 * Delete a category
 */
export async function deleteCategory(id: string): Promise<ApiResponse<{ success: boolean }>> {
  return fetchApi<{ success: boolean }>(`/categories/${id}`, {
    method: 'DELETE',
  });
}

// ==================
// Export API
// ==================

/**
 * Export all items as JSON file
 * Downloads a JSON file containing all items with their categories
 */
export async function exportJson(): Promise<void> {
  const response = await fetch(`${API_BASE}/export/json`);
  if (!response.ok) {
    throw new Error(`Export failed: ${response.statusText}`);
  }
  const blob = await response.blob();
  triggerDownload(blob, `bookmarks-${new Date().toISOString().split('T')[0]}.json`);
}

/**
 * Export all items as HTML bookmark file
 * Downloads an HTML file in Netscape Bookmark format
 */
export async function exportHtml(): Promise<void> {
  const response = await fetch(`${API_BASE}/export/html`);
  if (!response.ok) {
    throw new Error(`Export failed: ${response.statusText}`);
  }
  const blob = await response.blob();
  triggerDownload(blob, `bookmarks-${new Date().toISOString().split('T')[0]}.html`);
}

/**
 * Trigger browser file download from a blob
 */
function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Download a URL as a file. Used by the per-facet export — the server sets
 * the Content-Disposition filename so we can pass it through directly.
 */
async function downloadUrl(url: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Export failed: ${response.statusText}`);
  // Prefer the server-set filename; fall back to a generic one.
  const cd = response.headers.get('Content-Disposition') ?? '';
  const m = cd.match(/filename="?([^"]+)"?/);
  const filename = m?.[1] ?? `export-${new Date().toISOString().split('T')[0]}`;
  const blob = await response.blob();
  triggerDownload(blob, filename);
}

// ==================
// Import API (arg-less — credentials live in oauth_tokens)
// ==================

export interface DriftRecord {
  id: string;
  title: string;
  url: string;
  source_type: string;
  source_id: string;
  updated_at: string;
}

export interface DriftResult {
  totalBefore: number;
  totalAfter: number;
  added: number;
  removed: number;
  unchanged: number;
  sampleAdded: DriftRecord[];
  sampleRemoved: DriftRecord[];
}

export interface DriftResponse {
  source_type: string;
  cutoff: string | null;
  removed: DriftRecord[];
}

// Re-import drift — every import response carries the same DriftResult shape
// (see server/src/ai/drift.ts). The route returns the connector-specific
// fields plus `drift`. We type the result loosely here because each connector
// has a different return shape; callers that care should assert.
export type WithDrift<T> = T & { drift?: DriftResult };

export interface DriftSourceSummary {
  source_type: string;
  last_import: string | null;
  total: number;
  before_last: number;
  removed: number;
}

export async function getDrift(sourceType: string): Promise<ApiResponse<DriftResponse>> {
  return fetchApi<DriftResponse>(`/drift/${encodeURIComponent(sourceType)}`);
}

export async function getDriftRecent(): Promise<ApiResponse<{ sources: DriftSourceSummary[] }>> {
  return fetchApi<{ sources: DriftSourceSummary[] }>('/drift/recent');
}

export async function importGitHub(): Promise<ApiResponse<WithDrift<{ success: boolean; imported: number; message: string }>>> {
  return fetchApi('/import/github', { method: 'POST' });
}

export async function importChrome(): Promise<ApiResponse<WithDrift<{ success: boolean; imported: number; message: string }>>> {
  return fetchApi('/import/chrome', { method: 'POST' });
}

export async function importBluesky(): Promise<ApiResponse<WithDrift<{ success: boolean; imported: number; message: string }>>> {
  return fetchApi('/import/bluesky', { method: 'POST' });
}

export async function importYouTube(): Promise<ApiResponse<WithDrift<{ success: boolean; imported: number; message: string }>>> {
  return fetchApi('/import/youtube/import', { method: 'POST' });
}

// File-upload importers. Caller passes the raw text of the exported file;
// server POSTs it through the relevant connector. The same body is valid for
// all three — they're differ only in which server-side connector parses it.
export async function importPocketWallabagOpml(
  source: 'pocket' | 'wallabag' | 'opml',
  content: string,
): Promise<ApiResponse<WithDrift<{ success: boolean; imported: number; message: string }>>> {
  return fetchApi(`/import/${source}`, { method: 'POST', body: JSON.stringify({ content }) });
}

// Binary upload importer (e.g. the Meta Horizon ZIP). The file is POSTed as
// raw bytes with its own content type — the server has a raw body parser
// mounted for these routes, so nothing is base64'd on the way through.
export async function importBinaryUpload(
  source: string,
  file: File,
): Promise<ApiResponse<WithDrift<{ success: boolean; imported: number; message: string }>>> {
  const response = await fetch(`/api/import/${source}`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file,
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    return { error: errorData.error || `HTTP ${response.status}` };
  }
  const data = await response.json();
  return { data };
}

export async function importFacebookExport(): Promise<ApiResponse<WithDrift<{ success: boolean; imported: number; pagesImported: number; groupsImported: number; method: string; message: string }>>> {
  // Uploads the JSON body provided. Most callers will go through the Setup card
  // for the upload-after-fallback case (Facebook API is permission-blocked for
  // most non-reviewed apps).
  return fetchApi('/import/facebook/upload', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

// ==================
// Setup API
// ==================

export interface SetupSource {
  id: string;
  label: string;
  kind: 'token' | 'oauth' | 'upload';
  help: string;
  helpUrl?: string;
  // Optional — present iff the source accepts a manually-pasted token as
  // a fallback to OAuth. The SetupCard renders an "Or paste a token" toggle
  // when this is set.
  tokenFallback?: {
    help: string;
    bodyKey?: string;
    helpUrl?: string;
    noRefresh?: boolean;
  };
  // Optional — present iff kind === 'upload'. The card renders a file
  // picker and POSTs the file body straight to /api/import/:id.
  upload?: {
    accept: string;
    binary?: boolean;   // read as bytes and POST raw (e.g. a ZIP), not as text
  };
}

export interface SetupStatus {
  configured: string[];
  last_import: Record<string, string | null>;
  sources: SetupSource[];
}

export interface SetupDiagnoseResult {
  ok: boolean;
  configuredRedirectUri?: string;
  expectedRedirectUri?: string;
  hint?: string;
  error?: string;
}

export async function getSetupStatus(): Promise<ApiResponse<SetupStatus>> {
  return fetchApi<SetupStatus>('/setup/status');
}

export async function saveSetupCredentials(source: string, payload: Record<string, unknown>): Promise<ApiResponse<{ ok: boolean }>> {
  return fetchApi<{ ok: boolean }>(`/setup/credentials/${source}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function clearSetupCredentials(source: string): Promise<ApiResponse<{ ok: boolean }>> {
  return fetchApi<{ ok: boolean }>(`/setup/credentials/${source}`, { method: 'DELETE' });
}

export async function testSetupSource(source: string): Promise<ApiResponse<{ ok: boolean | string; error?: string }>> {
  return fetchApi<{ ok: boolean | string; error?: string }>(`/setup/test/${source}`, { method: 'POST' });
}

export async function startSetupOAuth(source: string): Promise<ApiResponse<{ authUrl: string }>> {
  return fetchApi<{ authUrl: string }>(`/setup/oauth/${source}/start`);
}

// Returns the configured redirect URI + a hint about what's wrong (Google
// expects the URI to be registered; Facebook typically wants App Review).
// Surfaces on the SetupCard when an OAuth connect fails.
export async function diagnoseSetupSource(source: string): Promise<ApiResponse<SetupDiagnoseResult>> {
  return fetchApi<SetupDiagnoseResult>(`/setup/oauth/${source}/diagnose`, { method: 'POST' });
}

// ==================
// Facet export — provisioning dossier per facet (Phase 3 #1)
// ==================

/**
 * Download a single facet's provisioning dossier as JSON. The server produces
 * a `{facet, provisioning, entities[]}` shape: email + channels.needed +
 * apps checklist at top, then per-entity items.
 */
export async function exportFacetJson(facetId: string): Promise<void> {
  await downloadUrl(`${API_BASE}/export/facets/${facetId}/facet.json`);
}

/**
 * Printable HTML checklist for one facet — same data as the JSON export,
 * rendered with checkbox bullets per channel/app + an entity table.
 */
export async function exportFacetHtml(facetId: string): Promise<void> {
  await downloadUrl(`${API_BASE}/export/facets/${facetId}/facet.html`);
}

// ==================
// Facets API
// ==================

export async function getFacets(): Promise<ApiResponse<import('../types').Facet[]>> {
  return fetchApi<import('../types').Facet[]>('/facets');
}

export async function getFacet(id: string): Promise<ApiResponse<import('../types').Facet>> {
  return fetchApi<import('../types').Facet>(`/facets/${id}`);
}

export interface FacetOverlapFacet {
  id: string;
  name: string;
  entityCount: number;
}
export interface FacetOverlap {
  facets: FacetOverlapFacet[];
  matrix: number[][];
}
export async function getFacetOverlap(): Promise<ApiResponse<FacetOverlap>> {
  return fetchApi<FacetOverlap>('/facets/overlap');
}

export async function createFacet(input: import('../types').CreateFacetInput): Promise<ApiResponse<import('../types').Facet>> {
  return fetchApi<import('../types').Facet>('/facets', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateFacet(id: string, input: import('../types').UpdateFacetInput): Promise<ApiResponse<import('../types').Facet>> {
  return fetchApi<import('../types').Facet>(`/facets/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function deleteFacet(id: string): Promise<ApiResponse<{ success: boolean }>> {
  return fetchApi<{ success: boolean }>(`/facets/${id}`, { method: 'DELETE' });
}

export async function suggestFacets(): Promise<ApiResponse<import('../types').SuggestResponse>> {
  return fetchApi<import('../types').SuggestResponse>('/facets/suggest', { method: 'POST' });
}

export async function mergeEntities(keepId: string, mergeIds: string[]): Promise<ApiResponse<{ success: boolean; keepId: string; merged: string[]; itemsRepointed: number }>> {
  return fetchApi<{ success: boolean; keepId: string; merged: string[]; itemsRepointed: number }>('/facets/merge', {
    method: 'POST',
    body: JSON.stringify({ keepId, mergeIds }),
  });
}

export async function assignEntities(facetId: string, entityIds: string[]): Promise<ApiResponse<{ success: boolean; assigned: number }>> {
  return fetchApi<{ success: boolean; assigned: number }>(`/facets/${facetId}/assign`, {
    method: 'POST',
    body: JSON.stringify({ entityIds }),
  });
}

export async function unassignEntities(facetId: string, entityIds: string[]): Promise<ApiResponse<{ success: boolean; unassigned: number }>> {
  return fetchApi<{ success: boolean; unassigned: number }>(`/facets/${facetId}/unassign`, {
    method: 'POST',
    body: JSON.stringify({ entityIds }),
  });
}

// ==================
// Entities API
// ==================

/**
 * List entities. With `unassigned: true` returns the lighter UnassignedEntity
 * shape (host + item count, no facet binding). Otherwise the full Entity.
 */
export async function listEntities(params: { unassigned?: boolean; facetId?: string; limit?: number; offset?: number } = {}): Promise<ApiResponse<unknown[]>> {
  const q = new URLSearchParams();
  if (params.unassigned) q.set('unassigned', 'true');
  if (params.facetId) q.set('facetId', params.facetId);
  if (params.limit) q.set('limit', String(params.limit));
  if (params.offset) q.set('offset', String(params.offset));
  const qs = q.toString();
  return fetchApi<unknown[]>(qs ? `/entities?${qs}` : '/entities');
}

export async function renameEntity(id: string, name: string): Promise<ApiResponse<import('../types').Entity>> {
  return fetchApi<import('../types').Entity>(`/entities/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
}

// ==================
// Scraper API
// ==================

export interface AddScraperSiteInput {
  url: string;
  hint?: string;
  depth?: number;
}

export async function addScraperSites(sites: AddScraperSiteInput[]): Promise<ApiResponse<{ inserted: import('../types').ScraperSite[] }>> {
  return fetchApi<{ inserted: import('../types').ScraperSite[] }>('/scraper/sites', {
    method: 'POST',
    body: JSON.stringify({ sites }),
  });
}

export async function getScraperSites(): Promise<ApiResponse<import('../types').ScraperSite[]>> {
  return fetchApi<import('../types').ScraperSite[]>('/scraper/sites');
}

export async function getScraperSitePages(id: string): Promise<ApiResponse<import('../types').ScraperPage[]>> {
  return fetchApi<import('../types').ScraperPage[]>(`/scraper/sites/${id}/pages`);
}

export async function signalScraperLogin(id: string): Promise<ApiResponse<{ id: string; status: string }>> {
  return fetchApi<{ id: string; status: string }>(`/scraper/sites/${id}/login-complete`, {
    method: 'POST',
  });
}

export async function deleteScraperSite(id: string): Promise<ApiResponse<{ success: boolean }>> {
  return fetchApi<{ success: boolean }>(`/scraper/sites/${id}`, { method: 'DELETE' });
}

// Retry a failed or completed crawl — resets status to 'queued', drops
// stale pages + observations, re-enqueues. 409 if not in a retryable state.
export async function retryScraperSite(id: string): Promise<ApiResponse<{ id: string; status: string; depth: number }>> {
  return fetchApi<{ id: string; status: string; depth: number }>(`/scraper/sites/${id}/retry`, { method: 'POST' });
}

// Per-site config override (currently depth). 409 once the worker has claimed
// the site — depth only takes effect at crawl time.
export async function patchScraperSite(id: string, body: { depth?: number }): Promise<ApiResponse<{ id: string; status: string; depth: number }>> {
  return fetchApi<{ id: string; status: string; depth: number }>(`/scraper/sites/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export interface IdentityObservation {
  id: string;
  kind: 'follow' | 'saved' | 'like' | 'profile_meta';
  label: string;
  target_url: string | null;
  target_name: string | null;
  weight: number;
  observed_at: string;
}

export async function getScraperObservations(siteId: string): Promise<ApiResponse<IdentityObservation[]>> {
  return fetchApi<IdentityObservation[]>(`/scraper/sites/${siteId}/observations`);
}

export function scraperPageScreenshotUrl(pageId: string): string {
  return `${API_BASE}/scraper/pages/${pageId}/screenshot`;
}

export function scraperPageHtmlUrl(pageId: string): string {
  return `${API_BASE}/scraper/pages/${pageId}/html`;
}
