// sources.ts — single data table describing each Setup card.
//
// NOT a registry / connector interface. Per the user's direction
// (2026-07-23): "no abstraction with one implementation, no factory
// for one product". Each connector is a flat file; this table is just
// what the SetupView needs to render one card per source and what the
// setup.ts routes need to validate POST /credentials/:source calls.

export type SourceKind = 'token' | 'oauth' | 'upload';

export interface SourceDef {
  id: string;                          // canonical id used as route param + oauth_tokens.source
  label: string;                       // human label for the card
  kind: SourceKind;                    // 'token' = body POST; 'oauth' = Connect button + redirect dance; 'upload' = file picker
  help: string;                        // short guidance shown under the input/button
  helpUrl?: string;                    // optional "how to get a token" link
  tokenFallback?: {                    // OAuth sources that ALSO accept a token via Setup
    help: string;                      //   guidance for the token input
    bodyKey?: string;                  //   field name in the POST body (default 'token')
    helpUrl?: string;                  //   "where to get the token" deep link
    noRefresh?: boolean;               //   when true, the pasted token is single-use (no refresh expected)
  };
  // 'upload' kind: how the file is read. The SetupCard renders a file picker,
  // reads the file as text, and POSTs it to /api/import/:id with { content: <text> }.
  upload?: {
    accept: string;                    // <input accept="..."> filter
    binary?: boolean;                  // read the file as bytes and POST it raw (e.g. a ZIP)
  };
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
    kind: 'upload',
    help: 'Upload Bookmarks JSON exported from chrome://bookmarks → Bookmark Manager → ⋯ → Export.',
    upload: { accept: '.json,application/json' },
  },
  {
    id: 'pocket',
    label: 'Pocket',
    kind: 'upload',
    help: 'Upload the CSV exported from Pocket (Settings → Export → Save → CSV).',
    upload: { accept: '.csv,text/csv' },
  },
  {
    id: 'wallabag',
    label: 'Wallabag',
    kind: 'upload',
    help: 'Upload the JSON exported from Wallabag (Settings → Export → JSON).',
    upload: { accept: '.json,application/json' },
  },
  {
    id: 'opml',
    label: 'OPML / RSS / YouTube channels',
    kind: 'upload',
    help: 'Upload an OPML 2.0 file from any reader — covers blog feeds, YouTube channel subscriptions, podcasts.',
    upload: { accept: '.opml,.xml,text/xml,application/xml' },
  },
  {
    id: 'meta_horizon',
    label: 'Meta Horizon',
    kind: 'upload',
    help: 'Upload the ZIP from Meta Accounts Center → Settings → Download your information (choose JSON, All time). Horizon profile, connections, worlds saved and worlds visited are read; telemetry and chat logs are dropped.',
    upload: { accept: '.zip,application/zip', binary: true },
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
    help: 'Google OAuth — registers this server as your client. OR paste a Google API access token from OAuth 2.0 Playground if the developer console redirect URI is a problem.',
    tokenFallback: {
      help: 'Use OAuth 2.0 Playground (https://developers.google.com/oauthplayground) with the YouTube Data API v3 scope, then paste the access token here. Limited lifetime — reissue when it expires.',
      helpUrl: 'https://developers.google.com/oauthplayground',
      noRefresh: true,
    },
  },
  {
    id: 'youtube_watchlater',
    label: 'YouTube "Save for later"',
    kind: 'oauth',
    help: 'Reuses Google OAuth — pulls Watch Later + saved playlists.',
    tokenFallback: {
      help: 'Same Playground token works (Watch Later reads use the same YouTube Data API scope).',
      helpUrl: 'https://developers.google.com/oauthplayground',
      noRefresh: true,
    },
  },
  {
    id: 'facebook',
    label: 'Facebook',
    kind: 'oauth',
    help: 'Facebook OAuth may be permission-blocked depending on app review state. OR paste a long-lived Graph API user token from the Graph API Explorer.',
    tokenFallback: {
      help: 'Mint a long-lived user access token at https://developers.facebook.com/tools/explorer/ — click "Generate Access Token", then in Settings & Tools extend it to 60 days.',
      helpUrl: 'https://developers.facebook.com/tools/explorer/',
      bodyKey: 'accessToken',
    },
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
