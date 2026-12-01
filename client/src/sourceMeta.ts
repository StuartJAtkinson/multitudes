import type { SourceType } from './types';

// One entry per source-type: human label + brand colours for table pills.
// Shared so any view that needs to show a source_type as something other
// than the raw enum (ItemsTable's pills, DriftBanner's banner text, ...)
// reads from one place.
export const SOURCE_META: Record<SourceType, { label: string; bg: string; fg: string }> = {
  chrome_bookmark:       { label: 'Chrome',     bg: '#f1f5f9', fg: '#0f172a' },
  github_star:           { label: 'GitHub',     bg: '#0f172a', fg: '#ffffff' },
  bluesky_follow:        { label: 'Bluesky',    bg: '#1185fe', fg: '#ffffff' },
  youtube_subscription:  { label: 'YouTube',    bg: '#fee2e2', fg: '#dc2626' },
  youtube_watchlater:    { label: 'YT Saved',   bg: '#fef3c7', fg: '#b45309' },
  facebook_like:         { label: 'FB Like',    bg: '#dbeafe', fg: '#1d4ed8' },
  facebook_page:         { label: 'Facebook',   bg: '#dbeafe', fg: '#1d4ed8' },
  mastodon_follow:       { label: 'Mastodon',   bg: '#e9d5ff', fg: '#6b21a8' },
  reddit_subreddit:      { label: 'Reddit',     bg: '#fee2e2', fg: '#b91c1c' },
  x_follow:              { label: 'X',          bg: '#0f172a', fg: '#ffffff' },
  spotify_artist:        { label: 'Spotify',    bg: '#dcfce7', fg: '#15803d' },
  pocket_save:           { label: 'Pocket',     bg: '#fee2e2', fg: '#d63a2e' },
  wallabag_entry:        { label: 'Wallabag',   bg: '#dcfce7', fg: '#2c7a3f' },
  wallabag_star:         { label: 'Wallabag ★', bg: '#fef3c7', fg: '#b45309' },
  opml_subscription:     { label: 'RSS/OPML',   bg: '#fed7aa', fg: '#9a3412' },
  meta_horizon_friend:      { label: 'Horizon Friend', bg: '#e0f2fe', fg: '#0369a1' },
  meta_horizon_avatar:      { label: 'Horizon Avatar', bg: '#fae8ff', fg: '#a21caf' },
  meta_horizon_world_saved: { label: 'Horizon World ★', bg: '#fef3c7', fg: '#b45309' },
  meta_horizon_world_visited:{ label: 'Horizon World',  bg: '#f1f5f9', fg: '#0f172a' },
  manual:                { label: 'Manual',     bg: '#f3f4f6', fg: '#374151' },
};
