export type SourceType = 
  | 'chrome_bookmark' 
  | 'github_star' 
  | 'bluesky_follow' 
  | 'youtube_subscription' 
  | 'facebook_like' 
  | 'manual';

export interface Item {
  id: string;
  title: string;
  url: string;
  sourceType: SourceType;
  sourceId?: string;
  description?: string;
  metadata: Record<string, unknown>;
  categoryId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateItemInput {
  title: string;
  url: string;
  sourceType: SourceType;
  sourceId?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  categoryId?: string;
}
