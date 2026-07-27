// llm_providers.ts — provider catalogue + chain construction.
//
// Mirrors git-suite/services/llm_providers.py: hardcoded per-provider call
// URLs (not user-configurable — base URLs change rarely), explicit
// api_type, default models, and exhaust-pattern substrings. The chain is
// built from explicit priority order in env (LLM_PRIORITY_ORDER, comma-
// separated names) and falls back to DEFAULT_PRIORITY.
//
// ponytail: no live model fetch here. git-suite queries each provider's
// listing endpoint, but model lists drift slowly and the catalogue is
// stable enough — a user whose model isn't listed sets LLM_MODEL_<NAME>.

export type ApiType = 'anthropic' | 'openai_compat' | 'ollama';

export interface ProviderMeta {
  displayName: string;
  apiType: ApiType;
  baseUrl: string;                       // empty for anthropic → resolved per-call
  keyEnv: string;                        // env var name that holds the API key
  keyHint: string;                       // shape of the key, for UI help
  needsKey: boolean;
  models: string[];
  defaultModel: string;
  exhaustPatterns: string[];
}

// Catalogue. Same shape as belzona-tickets/llm_providers.py's PROVIDERS
// dict — exhaustive patterns for failover detection.
export const PROVIDERS: Record<string, ProviderMeta> = {
  anthropic: {
    displayName: 'Anthropic',
    apiType: 'anthropic',
    baseUrl: '',
    keyEnv: 'ANTHROPIC_API_KEY',
    keyHint: 'sk-ant-...',
    needsKey: true,
    models: ['claude-haiku-4-5-20251001', 'claude-sonnet-4-6', 'claude-opus-4-7'],
    defaultModel: 'claude-haiku-4-5-20251001',
    exhaustPatterns: ['credit balance is too low', 'insufficient_quota', 'billing_not_active'],
  },
  openai: {
    displayName: 'OpenAI',
    apiType: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1',
    keyEnv: 'OPENAI_API_KEY',
    keyHint: 'sk-...',
    needsKey: true,
    models: ['gpt-4o-mini', 'gpt-4o', 'o3-mini'],
    defaultModel: 'gpt-4o-mini',
    exhaustPatterns: ['insufficient_quota', 'exceeded your current quota', 'billing hard limit'],
  },
  openrouter: {
    displayName: 'OpenRouter',
    apiType: 'openai_compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyEnv: 'OPENROUTER_API_KEY',
    keyHint: 'sk-or-...',
    needsKey: true,
    models: ['anthropic/claude-haiku-4-5', 'openai/gpt-4o-mini', 'meta-llama/llama-3.3-70b-instruct'],
    defaultModel: 'anthropic/claude-haiku-4-5',
    exhaustPatterns: ['insufficient credits', 'rate limit exceeded'],
  },
  deepseek: {
    displayName: 'DeepSeek',
    apiType: 'openai_compat',
    baseUrl: 'https://api.deepseek.com/v1',
    keyEnv: 'DEEPSEEK_API_KEY',
    keyHint: 'sk-...',
    needsKey: true,
    models: ['deepseek-chat', 'deepseek-reasoner'],
    defaultModel: 'deepseek-chat',
    exhaustPatterns: ['insufficient balance', 'account balance is insufficient', 'quota exceeded'],
  },
  ollama: {
    displayName: 'Ollama (local)',
    apiType: 'ollama',
    baseUrl: process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
    keyEnv: '',
    keyHint: 'no key',
    needsKey: false,
    models: ['llama3.2', 'qwen2.5', 'mistral'],
    defaultModel: 'llama3.2',
    exhaustPatterns: [],
  },
};

// Default order when LLM_PRIORITY_ORDER is unset. Anthropic first — that's
// the provider the rest of the codebase already targets.
export const DEFAULT_PRIORITY = ['anthropic', 'openai', 'openrouter', 'deepseek', 'ollama'];

export function resolveExplicitOrder(): string[] {
  const raw = process.env.LLM_PRIORITY_ORDER;
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

export function modelFor(name: string): string {
  const fromEnv = process.env[`LLM_MODEL_${name.toUpperCase()}`];
  if (fromEnv) return fromEnv;
  return PROVIDERS[name]?.defaultModel ?? '';
}

export function buildChain(): Array<{ name: string; key: string; model: string }> {
  const explicit = resolveExplicitOrder();
  const order = [...explicit, ...DEFAULT_PRIORITY.filter((p) => !explicit.includes(p))];
  const chain: Array<{ name: string; key: string; model: string }> = [];
  for (const name of order) {
    const meta = PROVIDERS[name];
    if (!meta) continue;
    const key = meta.keyEnv ? (process.env[meta.keyEnv] ?? '') : '';
    if (meta.needsKey && !key) continue;
    // Keyless providers (ollama) require explicit opt-in — never hammer
    // localhost when the user hasn't configured them.
    if (!meta.needsKey && !explicit.includes(name)) continue;
    chain.push({ name, key, model: modelFor(name) });
  }
  return chain;
}

export function hasProvider(): boolean {
  return buildChain().length > 0;
}