// Source types from the backend
export type SourceType = 
  | 'chrome_bookmark' 
  | 'github_star' 
  | 'bluesky_follow' 
  | 'youtube_subscription' 
  | 'facebook_like' 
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
