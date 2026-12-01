// Source types from the backend
export type SourceType =
  | 'chrome_bookmark'
  | 'github_star'
  | 'bluesky_follow'
  | 'youtube_subscription'
  | 'youtube_watchlater'
  | 'facebook_like'
  | 'facebook_page'
  | 'mastodon_follow'
  | 'reddit_subreddit'
  | 'x_follow'
  | 'spotify_artist'
  | 'pocket_save'
  | 'wallabag_entry'
  | 'wallabag_star'
  | 'opml_subscription'
  | 'meta_horizon_friend'
  | 'meta_horizon_avatar'
  | 'meta_horizon_world_saved'
  | 'meta_horizon_world_visited'
  | 'manual';

// Item model from backend
export interface Item {
  id: string;
  title: string;
  url: string;
  sourceType: SourceType;
  source_id?: string;
  description?: string;
  metadata: Record<string, unknown>;
  category_id?: string;
  created_at: Date;
  updated_at: Date;
}

// Input type for creating items
export interface CreateItemInput {
  title: string;
  url: string;
  sourceType: SourceType;
  sourceId?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  categoryId?: string;
}

// Input type for updating items
export interface UpdateItemInput {
  title?: string;
  description?: string;
  categoryId?: string | null;
}

// Category model from backend
export interface Category {
  id: string;
  name: string;
  parent_id?: string;
  path: string;
  created_at: Date;
  updated_at: Date;
}

// Input type for creating categories
export interface CreateCategoryInput {
  name: string;
  parentId?: string;
}

// API response types
export interface ApiResponse<T> {
  data?: T;
  error?: string;
  details?: Record<string, unknown>;
}

// Pagination params
export interface ListParams {
  sourceType?: SourceType;
  categoryId?: string;
  limit?: number;
  offset?: number;
}

// Facet model from backend
export interface Facet {
  id: string;
  name: string;
  email: string | null;
  channels: Record<string, 'needed' | 'unnecessary'>;
  apps: string[];
  entityCount: number;
  created_at: Date;
  updated_at: Date;
}

// Input type for creating a facet
export interface CreateFacetInput {
  name: string;
  email?: string | null;
  channels?: Record<string, 'needed' | 'unnecessary'>;
  apps?: string[];
  entityIds?: string[];
}

// Patch type for updating a facet (all fields optional)
export interface UpdateFacetInput {
  name?: string;
  email?: string | null;
  channels?: Record<string, 'needed' | 'unnecessary'>;
  apps?: string[];
}

// Entity model from backend
export interface Entity {
  id: string;
  name: string;
  kind: 'person' | 'business' | 'product' | 'media';
  facetId: string | null;
  decided: boolean;
  wikidataQid?: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

// Lighter shape returned by the unassigned view (no facetId, has primaryHost/itemCount)
export interface UnassignedEntity {
  id: string;
  name: string;
  kind: 'person' | 'business' | 'product' | 'media';
  primaryHost: string | null;
  itemCount: number;
  decided: boolean;
  wikidataQid?: string | null;
}

// A proposed facet from POST /api/facets/suggest
export interface ProposedFacet {
  name: string;
  entityIds: string[];
  channels: Record<string, 'needed' | 'unnecessary'>;
  rationale?: string;
}

export interface SuggestResponse {
  facets: ProposedFacet[];
  unassigned: string[];
  source: 'llm' | 'heuristic';
  anchors: Array<{
    id: string;
    name: string;
    email: string | null;
    channels: Record<string, 'needed' | 'unnecessary'>;
  }>;
  dedupe: ProposedMerge[];
}

export interface ProposedMerge {
  keepId: string;
  mergeIds: string[];
  confidence: 'high' | 'medium' | 'wikidata';
  rationale: string;
}

// Per-entity shape the LLM dedupe prompt was given. Used to render the
// Duplicates review panel without a follow-up fetch.
export interface DedupeEntityDetail {
  id: string;
  name: string;
  kind: 'person' | 'business' | 'product' | 'media';
  host: string | null;
  sampleUrls: string[];
}

// ── Scraper (Phase 4 — Playwright-driven rich-identity scraper) ────────────
//
// Status transitions: queued → needs_login → crawling → crawled (or failed).
// The user pastes URLs, the worker opens each in a persistent Chromium
// context, waits for the user to click "ready" after logging in, then
// crawls depth-N saving HTML+screenshot per page.

export type ScraperSiteStatus = 'queued' | 'needs_login' | 'crawling' | 'crawled' | 'failed';

export interface ScraperSite {
  id: string;
  url: string;
  hint: string | null;
  depth: number;
  status: ScraperSiteStatus;
  error_message: string | null;
  last_login_at: string | null;
  page_count: number;
  created_at: string;
  updated_at: string;
}

export interface ScraperPage {
  id: string;
  url: string;
  depth: number;
  html_path: string | null;
  screenshot_path: string | null;
  title: string | null;
  crawled_at: string;
}
