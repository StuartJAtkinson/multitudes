// embeddings.ts — minimal OpenAI-compatible embedding client + cosine.
//
// Mirrors git-suite/services/embeddings.py: one provider (OpenAI-compatible
// HTTP), one cache (in-memory only for now — the LLM confirm pass owns
// persistence), one `cosine` function. A provider-chain is a separate
// debt item; this is the boring first cut.
//
// The caller passes `null` when no API key is configured; clusterByCosine
// in cluster.ts falls back to the token-overlap union-find in that case.

export type Embedding = number[];

export interface EmbeddingsProvider {
  embed(texts: string[]): Promise<Embedding[] | null>;
}

/**
 * OpenAI-compatible embedding client. Reads OPENAI_API_KEY +
 * OPENAI_EMBEDDING_MODEL (default text-embedding-3-small). Returns null
 * when no key is set so callers can fall back to a non-embedding path.
 *
 * ponytail: no retry, no batching-optimizer, no vector-store cache — the
 * entity set is small enough that one HTTP call is fine. Add a cache +
 * per-call retry once the LLM confirm pass runs end-to-end.
 */
export function openAICompatProvider(opts?: { baseUrl?: string; model?: string }): EmbeddingsProvider {
  const baseUrl = opts?.baseUrl || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  const model = opts?.model || process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small';
  return {
    async embed(texts: string[]): Promise<Embedding[] | null> {
      if (texts.length === 0) return [];
      const apiKey = process.env.OPENAI_API_KEY;
      if (!apiKey) return null;
      try {
        const r = await fetch(`${baseUrl}/embeddings`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ model, input: texts }),
        });
        if (!r.ok) return null;
        const data = await r.json() as { data: Array<{ embedding: Embedding }> };
        return data.data.map((d) => d.embedding);
      } catch {
        return null;
      }
    },
  };
}

/**
 * Standard cosine similarity. Returns 0 for mismatched / empty vectors so
 * union-find never links on a missing dimension. Mirrors the Python
 * `embeddings.cosine()` shape exactly.
 */
export function cosine(a: Embedding, b: Embedding): number {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  const den = Math.sqrt(na) * Math.sqrt(nb);
  return den > 0 ? dot / den : 0;
}