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

export function redirectOrigin(): string {
  return process.env.UI_ORIGIN || 'http://localhost:5173';
}
