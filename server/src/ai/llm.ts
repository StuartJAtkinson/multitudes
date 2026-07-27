// llm.ts — multi-provider failover LLM call.
//
// Borrowed from git-suite/services/llm.py: priority-ordered provider chain,
// per-provider dispatch (Anthropic / OpenAI-compatible / Ollama), exhaust
// + transient detection with failover. Live model fetch (the git-suite
// extra) is omitted — model lists drift slowly, the catalogue is the
// ground truth.
//
// Public surface preserved where possible:
//   - complete(system, user) → LLMResult | null  (replaces callClaude)
//   - extractJson<T>(text) → T | null             (unchanged)
//
// Returns null when no provider is configured OR every configured
// provider fails. Callers (currently facets.ts) already handle null.

import { PROVIDERS, buildChain, hasProvider, type ProviderMeta } from './llm_providers.js';

export interface LLMResult {
  text: string;
}

class ProviderError extends Error {
  constructor(msg: string) { super(msg); this.name = 'ProviderError'; }
}

// ── failover floor ─────────────────────────────────────────────────────
// Index of the first provider worth trying on subsequent calls. Advances
// when a leading provider is found exhausted/dead so we don't hammer it.
// Module-scoped so a process-level Antrhopic-outage is remembered.
let floor = 0;
function resetFloor(): void { floor = 0; }

const TRANSIENT_PHRASES = [
  'econnreset', 'etimedout', 'enotfound', 'socket hang up',
  'rate limit', '429', '500', '502', '503', '504',
  'internal server error', 'bad gateway', 'service unavailable',
];

function isExhausted(msg: string, meta: ProviderMeta): boolean {
  const m = msg.toLowerCase();
  return meta.exhaustPatterns.some((p) => m.includes(p.toLowerCase()));
}
function isTransient(msg: string, meta: ProviderMeta): boolean {
  const m = msg.toLowerCase();
  return TRANSIENT_PHRASES.some((p) => m.includes(p)) && !isExhausted(msg, meta);
}

// ── per-provider HTTP calls ────────────────────────────────────────────

async function callAnthropic(meta: ProviderMeta, key: string, model: string, system: string, user: string): Promise<string> {
  // Mirror git-suite's max_tokens floor — Anthropic-compat providers (some
  // of them) emit a thinking block that eats budget if max_tokens is tight.
  let maxTokens = 4096;
  // Ponytail: callers don't pass a separate max_tokens — cluster prompts
  // want headroom, so 4096 is fine for both light JSON parses and the
  // suggest pass.
  const base = meta.baseUrl || 'https://api.anthropic.com/v1';
  const url = base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ProviderError(`Anthropic ${res.status}: ${body.slice(0, 200)}`);
  }
  const json = await res.json() as { content?: Array<{ type: string; text?: string }> };
  // Take the last text block — Anthropic-compat providers may emit an
  // intermediate `thinking` block before the answer.
  const text = [...(json.content ?? [])].reverse()
    .find((c) => c.type === 'text')?.text;
  if (!text) throw new ProviderError('Anthropic returned no text block');
  return text;
}

async function callOpenAICompat(meta: ProviderMeta, key: string, model: string, system: string, user: string): Promise<string> {
  const res = await fetch(`${meta.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        { role: 'user', content: user },
      ],
      max_tokens: 4096,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ProviderError(`OpenAI-compat ${meta.displayName} ${res.status}: ${body.slice(0, 200)}`);
  }
  const json = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
  const text = json.choices?.[0]?.message?.content;
  if (!text) throw new ProviderError(`${meta.displayName} returned no content`);
  return text;
}

async function callOllama(meta: ProviderMeta, model: string, system: string, user: string): Promise<string> {
  const res = await fetch(`${meta.baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        { role: 'user', content: user },
      ],
      stream: false,
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ProviderError(`Ollama ${res.status}: ${body.slice(0, 200)}`);
  }
  const json = await res.json() as { message?: { content?: string } };
  const text = json.message?.content;
  if (!text) throw new ProviderError('Ollama returned no content');
  return text;
}

async function dispatch(name: string, key: string, model: string, system: string, user: string): Promise<string> {
  const meta = PROVIDERS[name];
  if (meta.apiType === 'anthropic') return callAnthropic(meta, key, model, system, user);
  if (meta.apiType === 'openai_compat') return callOpenAICompat(meta, key, model, system, user);
  if (meta.apiType === 'ollama') return callOllama(meta, model, system, user);
  throw new ProviderError(`unknown api_type for ${name}`);
}

// ── public entry ──────────────────────────────────────────────────────

export async function complete(systemPrompt: string, userContent: string): Promise<LLMResult | null> {
  if (!hasProvider()) {
    console.log('[llm] no provider configured — skipping LLM refinement');
    return null;
  }
  const chain = buildChain();
  let idx = Math.min(floor, chain.length - 1);
  let lastErr: Error | null = null;
  while (idx < chain.length) {
    const { name, key, model } = chain[idx];
    try {
      const text = await dispatch(name, key, model, systemPrompt, userContent);
      if (!text.trim()) {
        console.warn(`[llm] ${name} returned empty — failing over`);
        floor = idx + 1;
        idx++;
        continue;
      }
      // Found a working provider — stick with it for the rest of the run.
      floor = idx;
      return { text };
    } catch (e) {
      lastErr = e as Error;
      const transient = isTransient(lastErr.message, PROVIDERS[name]);
      console.warn(`[llm] ${name} failed (${transient ? 'transient' : 'exhaust'}), failing over: ${lastErr.message.slice(0, 160)}`);
      floor = idx + 1;
      idx++;
    }
  }
  console.error('[llm] all providers failed:', lastErr?.message ?? 'no chain');
  return null;
}

/**
 * Strip ```json fences and any preamble the model might emit despite instructions.
 */
export function extractJson<T>(text: string): T | null {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fence ? fence[1] : text;
  const first = candidate.indexOf('{');
  if (first < 0) return null;
  let depth = 0;
  for (let i = first; i < candidate.length; i++) {
    const c = candidate[i];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(candidate.slice(first, i + 1)) as T;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

// ponytail: chain_summary() + resetFloor() exposed for the future /api/setup/llm
// status endpoint. Both are tiny — list the resolved chain (no secrets) for
// the Setup page to render a "currently using: openai (gpt-4o-mini)" line.
export interface ChainSummaryEntry {
  provider: string;
  display: string;
  model: string;
  active: boolean;
}

export function chainSummary(): ChainSummaryEntry[] {
  const chain = buildChain();
  return chain.map((entry, i) => ({
    provider: entry.name,
    display: PROVIDERS[entry.name]?.displayName ?? entry.name,
    model: entry.model,
    active: i === floor,
  }));
}

export function resetFailover(): void { resetFloor(); }