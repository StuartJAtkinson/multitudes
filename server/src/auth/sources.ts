// sources.ts — single data table describing each Setup card.
//
// NOT a registry / connector interface. Per the user's direction
// (2026-07-23): "no abstraction with one implementation, no factory
// for one product". Each connector is a flat file; this table is just
// what the SetupView needs to render one card per source and what the
// setup.ts routes need to validate POST /credentials/:source calls.

export type SourceKind = 'token' | 'oauth';

export interface SourceDef {
  id: string;                          // canonical id used as route param + oauth_tokens.source
  label: string;                       // human label for the card
  kind: SourceKind;                    // 'token' = body POST; 'oauth' = Connect button + redirect dance
  help: string;                        // short guidance shown under the input/button
  helpUrl?: string;                    // optional "how to get a token" link
}

export const SOURCES: SourceDef[] = [
  // Existing
  {
    id: 'github',
    label: 'GitHub',
    kind: 'token',
    help: 'Personal access token (classic, scope `repo`).',
    helpUrl: 'https://github.com/settings/tokens',
  },
  {
    id: 'chrome',
    label: 'Chrome Bookmarks',
    kind: 'token',
    help: 'Upload Bookmarks JSON exported from chrome://bookmarks → Bookmark Manager → ⋯ → Export.',
  },
  {
    id: 'bluesky',
    label: 'Bluesky',
    kind: 'token',
    help: 'Handle + app password (Settings → App Passwords).',
    helpUrl: 'https://bsky.app/settings/app-passwords',
  },
  {
    id: 'youtube',
    label: 'YouTube Subscriptions',
    kind: 'oauth',
    help: 'Google OAuth — pulls your subscriptions channel list.',
  },
  {
    id: 'youtube_watchlater',
    label: 'YouTube "Save for later"',
    kind: 'oauth',
    help: 'Reuses Google OAuth — pulls Watch Later + saved playlists.',
  },
  {
    id: 'facebook',
    label: 'Facebook',
    kind: 'oauth',
    help: 'OAuth (limited) or export upload from Settings → Your Facebook Information.',
  },

  // New sources (full pass)
  {
    id: 'mastodon',
    label: 'Mastodon',
    kind: 'token',
    help: 'Access token (Settings → Development → New Application — read scope).',
    helpUrl: 'https://docs.joinmastodon.org/client/intro/',
  },
  {
    id: 'reddit',
    label: 'Reddit',
    kind: 'oauth',
    help: 'OAuth — register a script-type app at reddit.com/prefs/apps.',
    helpUrl: 'https://www.reddit.com/prefs/apps/',
  },
  {
    id: 'x',
    label: 'X / Twitter',
    kind: 'oauth',
    help: 'OAuth 2.0 with PKCE — bookmarks + liked + following (limited by recent API restrictions).',
  },
  {
    id: 'spotify',
    label: 'Spotify',
    kind: 'oauth',
    help: 'OAuth — followed artists + liked tracks + saved podcasts.',
  },
];

export function findSource(id: string): SourceDef | undefined {
  return SOURCES.find((s) => s.id === id);
}
