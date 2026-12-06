# Roadmap — discord-transcriber

Goal: record a Discord TTRPG session as **per-player audio** and turn it into a
**speaker-attributed master transcript**. Per-player tracks make speaker
attribution ground truth (off the mic, not guessed), which is the biggest
accuracy win. Campaign-agnostic — reusable for any game.

Live task tracking is in [`ISSUES.md`](ISSUES.md); this file is the higher-level
plan and where each phase stands.

```
Discord voice ──[recorder-bot]──> per-player FLAC (aligned, shared t=0)
                                        │
                                  [WhisperX per track]
                                        │
                                   [merge by timestamp]
                                        │
                              master transcript (.md / .json)
                                        │
                                  [analysis — future]
```

## Phase 0 — Decisions · ✅ done
- Per-player multi-track over single mixed (ground-truth attribution).
- Minimal self-hosted recorder over full Craig (raw tracks → WhisperX; Craig's
  5-service stack is overkill here).
- Tooling split out of the campaign-lore repo into this standalone tool.

## Phase 1 — Recorder · ✅ built · ✅ real Discord test done
`recorder-bot/` — ~200-line `@discordjs/voice` bot. `/join` and `/stop`. One
continuous, silence-padded, time-aligned FLAC per speaker; best-effort finalize
on `SIGINT`/`SIGTERM`. Docker.
- **Done:** app + token created, real sessions recorded — `recorder-bot/recordings/`
  holds sessions from 2026-08-12 with aligned per-player FLAC.

## Phase 2 — Transcribe · ✅ built · ✅ first GPU run done
`transcribe/` — `transcribe.py` (WhisperX `large-v3` fp16 per track; VAD skips
the silence padding; no diarization since tracks are single-speaker) +
`merge_transcripts.py` (timestamp interleave → `master.md` / `master.json`).
Merge + filename parsing + a two-speaker-overlap smoke test pass on stdlib alone.
- **Done:** WhisperX `large-v3` fp16 confirmed working on an RTX 2080 SUPER
  against a recovered 9-minute session. No CUDA OOM at the default batch size,
  but the 8 GB card is still the constraint if sessions get longer
  (`--batch-size`, `int8`).

## Phase 3 — Validation · ✅ done
- **End-to-end dry run · ✅ done (2026-10-14 check):** `2026-06-23T16-25-25`,
  2 speakers — both FLACs exactly 41.296 s, `master.json` 23 segments sorted by
  start with 13 speaker changes; dialogue reads in order.
- **Long-session reliability · dropped as a test (decided 2026-10-14):** real
  game sessions exercise it naturally. If a long Discord session drops out,
  that's the signal to reconsider full Craig (reconnects lean on `@discordjs/voice`).
- **File handoff:** N/A for the current single-PC deploy (recorder writes to
  `recorder-bot/recordings/`, transcribe reads the same path). Revisit only if
  the recorder later moves to a separate box.

## Phase 4 — Analysis · ✅ V1 done, V2 in progress

V1 (done):
- SRT export (`analyse/srt.py`) — merged .srt per session
- NER entity extraction (`analyse/ner.py`) — spaCy `en_core_web_trf`, PERSON/GPE/LOC/ORG/PRODUCT/EVENT
- LLM summarisation (`analyse/summarise.py`) — one-shot, entity-informed; events, NPC interactions, plot hooks, summary, location descriptions
- **Webapp triggers each step** — the dashboard (`webapp/server.py`) is the only trigger: Clean, Transcribe, Summarise and the VTT chat pull are separate, independently-triggerable buttons. The bot does not spawn `pipeline.py` itself.
- **Multi-provider LLM failover** (`analyse/providers.py`) — `Provider` dataclass + `call_chain()` mirrors Atelier-Harness's `ProviderCredential` shape and adds the runtime failover Atelier never built. Presets: `anthropic`, `openai`, `openrouter`, `groq`, `deepseek`, `google`, `huggingface`, `ollama`, `litellm`. Priority list via `PROVIDERS="anthropic,openrouter,groq,google"`; per-slot model via `PROVIDER_<ID>_MODEL`. HTTP 429/529/5xx + body `rate_limit`/`quota`/`insufficient_quota` → cooldown 60s + advance. HTTP 401/403 → mark key-invalid (longer cooldown). Stdlib only (`urllib`); no SDK dependencies.
- **Bot LLM status** (`recorder-bot/index.js`) — `/status` only: it reports the effective provider order (from `PROVIDERS`) and which keys are present in the environment. `/keys` and `/llm-order` were deleted — pasting API keys into a Discord chat bought nothing, and nothing downstream read the in-memory registry.

V2 (decided, not built) — persistent knowledge graph, coreference resolution, map image linking, secret/open plan tracking, KG-informed summarisation, chunking for very long sessions.

Key V2 decisions already made:
- Object-property graph (not RDF triples): `nodes[]` + `edges[]` + typed `properties` sub-objects
- Coreference: `coreferee` first; add small LM coref only if recall is too low
- Map images: DM drops in `campaign/maps/<location>/`, human-in-loop link prompt on first mention
- Secret plans: `edges[].visibility: open|secret|dm_only`; player summaries exclude secrets they weren't present for
- Chunking: activates when session exceeds ~80% of LLM context window

## Design invariants (don't regress)
- **Shared `t=0` across tracks** is load-bearing — the merge is just sort-by-start.
  Guarded by `transcribe/tests/test_merge_overlap.py`.
- **Secrets never committed** — `.env`, `recordings/`, `*.flac`, `*.pcm` are
  gitignored.
- **Recorder stays minimal** — no web dashboard / OAuth / hosted downloads by
  design; tracks just land in a folder.
