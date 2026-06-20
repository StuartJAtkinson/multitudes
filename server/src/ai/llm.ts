// ponytail: raw fetch to the Anthropic Messages API instead of pulling in
// @anthropic-ai/sdk. One POST, no streaming, no tools — keeps the dep tree
// flat and the cluster endpoint startup trivial.

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_MODEL = 'claude-haiku-4-5-20251001';

export interface LLMResult {
  text: string;
  // ponytail: prompt_tokens/cache info omitted — caller doesn't need it yet.
}

export async function callClaude(systemPrompt: string, userContent: string): Promise<LLMResult | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.log('[llm] ANTHROPIC_API_KEY not set — skipping LLM refinement');
    return null;
  }

  const res = await fetch(ANTHROPIC_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL || DEFAULT_MODEL,
      max_tokens: 4096,
      system: systemPrompt,
      messages: [{ role: 'user', content: userContent }],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    console.error('[llm] Anthropic API error:', res.status, body.slice(0, 200));
    return null;
  }

  const json = await res.json() as {
    content?: Array<{ type: string; text?: string }>;
  };
  const text = json.content?.find(c => c.type === 'text')?.text;
  return text ? { text } : null;
}

/**
 * Strip ```json fences and any preamble the model might emit despite instructions.
 */
export function extractJson<T>(text: string): T | null {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fence ? fence[1] : text;
  // Find the first '{' and matching '}' by counting braces.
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