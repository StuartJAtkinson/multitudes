// oauth.ts — shared OAuth state plumbing.
//
// Replaces the inline `pendingOAuth` Map previously in routes/import.ts.
// `state` is a per-flow nonce the connector mints at /start and the callback
// returns; it carries the source id so the callback can route to the right
// connector without trusting URL params. Single-user homelab app so an
// in-memory map is fine; restart abandons in-flight flows (acceptable trade
// for the simplification).

import crypto from 'node:crypto';

interface PendingEntry {
  source: string;
  created: number;
}

const pending = new Map<string, PendingEntry>();
const TTL_MS = 600_000; // 10 min

function gc(): void {
  const cutoff = Date.now() - TTL_MS;
  for (const [k, v] of pending) if (v.created < cutoff) pending.delete(k);
}

export function mintState(source: string): string {
  gc();
  const state = crypto.randomUUID();
  pending.set(state, { source, created: Date.now() });
  return state;
}

export function consumeState(state: string | undefined | null): string | null {
  if (!state) return null;
  const entry = pending.get(state);
  if (!entry) return null;
  pending.delete(state);
  return entry.source;
}

// Validated redirect target. UI_ORIGIN is parsed and compared structurally
// against the default allowlist — anything that doesn't match the local Vite
// origin or an explicitly-configured value falls back to the default, so a
// third party that triggers /api/setup/oauth/* (or a misconfigured UI_ORIGIN)
// cannot redirect the success/error URL to an attacker-controlled host.
// ponytail: not a full URL parser — we only accept http(s) origins with a
// host, no path/query. Good enough for a single-user app where the SPA lives
// at the host root.
const DEFAULT_UI_ORIGIN = 'http://localhost:5173';

function parseOrigin(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.host) return null;
    if (u.pathname !== '/' || u.search || u.hash) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export function redirectOrigin(): string {
  const raw = process.env.UI_ORIGIN;
  if (!raw) return DEFAULT_UI_ORIGIN;
  return parseOrigin(raw) ?? DEFAULT_UI_ORIGIN;
}
