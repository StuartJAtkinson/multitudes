// ponytail: one-shot self-check for the LLM provider chain. Tests the chain
// builder, the priority order resolution, the floor state, and the
// no-provider / no-key fallback. No live HTTP — the chain is supposed to
// walk providers in order and surface failures; testing the dispatcher
// against a fake server is a heavier test fixture than this stub deserves.
//
// Run with: npx tsx scripts/check-llm-chain.ts
import { PROVIDERS, DEFAULT_PRIORITY, buildChain, hasProvider, resolveExplicitOrder, modelFor } from '../src/ai/llm_providers.js';
import { complete, chainSummary, resetFailover } from '../src/ai/llm.js';

let fail = 0;
const pass = (label: string, ok: boolean, extra?: string) => {
  if (!ok) { fail++; console.log(`FAIL ${label}${extra ? ' — ' + extra : ''}`); }
};

// Snapshot the env so we don't pollute it for other tests.
const ENV = { ...process.env };

function clearKeys() {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.OLLAMA_BASE_URL;
  delete process.env.LLM_PRIORITY_ORDER;
  delete process.env.LLM_MODEL_ANTHROPIC;
  delete process.env.LLM_MODEL_OPENAI;
}

function restoreEnv() {
  process.env = ENV;
}

// 1. Catalogue shape: every provider has the keys we rely on.
for (const [name, meta] of Object.entries(PROVIDERS)) {
  pass(`catalogue[${name}] apiType`, !!meta.apiType);
  pass(`catalogue[${name}] defaultModel`, !!meta.defaultModel);
  pass(`catalogue[${name}] keyEnv-or-no-needsKey`, !meta.needsKey || !!meta.keyEnv);
}

// 2. Default priority covers anthropic first.
pass('anthropic is first in DEFAULT_PRIORITY', DEFAULT_PRIORITY[0] === 'anthropic');

// 3. With no keys configured, buildChain is empty + hasProvider is false.
clearKeys();
pass('no keys → empty chain', buildChain().length === 0);
pass('no keys → hasProvider false', hasProvider() === false);

// 4. With only ANTHROPIC_API_KEY, chain is exactly one entry, anthropic.
clearKeys();
process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
const c1 = buildChain();
pass('anthropic-only chain length 1', c1.length === 1, `got ${c1.length}`);
pass('anthropic-only chain name', c1[0]?.name === 'anthropic', `got ${c1[0]?.name}`);
pass('anthropic-only chain model', c1[0]?.model === PROVIDERS.anthropic.defaultModel);

// 5. LLM_PRIORITY_ORDER swaps order; non-listed providers still included after.
clearKeys();
process.env.OPENAI_API_KEY = 'sk-test';
process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
process.env.LLM_PRIORITY_ORDER = 'openai,anthropic';
const c2 = buildChain();
pass('explicit order: openai first', c2[0]?.name === 'openai');
pass('explicit order: anthropic second', c2[1]?.name === 'anthropic');

// 6. LLM_MODEL_<NAME> overrides the default.
clearKeys();
process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
process.env.LLM_MODEL_ANTHROPIC = 'claude-sonnet-4-6';
pass('model override applied', buildChain()[0]?.model === 'claude-sonnet-4-6');

// 7. Ollama is keyless → must NOT appear unless explicitly opted-in.
clearKeys();
process.env.OLLAMA_BASE_URL = 'http://localhost:11434';
pass('ollama hidden without explicit order', !buildChain().some((c) => c.name === 'ollama'));
process.env.LLM_PRIORITY_ORDER = 'ollama';
pass('ollama appears with explicit order', buildChain().some((c) => c.name === 'ollama'));

// 8. complete() with no providers returns null and doesn't throw.
clearKeys();
resetFailover();
const out = await complete('sys', 'user');
pass('complete() with no providers → null', out === null);

// 9. chainSummary() works with one provider configured.
clearKeys();
process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
resetFailover();
const summary = chainSummary();
pass('chainSummary length 1', summary.length === 1);
pass('chainSummary first active', summary[0]?.active === true);
pass('chainSummary display name', summary[0]?.display === 'Anthropic');

// 10. modelFor reads env override directly.
clearKeys();
process.env.LLM_MODEL_OPENAI = 'gpt-4o';
pass('modelFor reads override', modelFor('openai') === 'gpt-4o');
delete process.env.LLM_MODEL_OPENAI;
pass('modelFor falls back to default', modelFor('openai') === PROVIDERS.openai.defaultModel);

// 11. resolveExplicitOrder parses commas / whitespace.
process.env.LLM_PRIORITY_ORDER = ' openai , anthropic , ';
pass('resolveExplicitOrder trims whitespace', JSON.stringify(resolveExplicitOrder()) === '["openai","anthropic"]');

restoreEnv();
console.log(`llm chain: ${fail === 0 ? 'OK' : 'FAIL'} (failures=${fail})`);
process.exit(fail ? 1 : 0);