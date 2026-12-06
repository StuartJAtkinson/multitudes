# MCP — discord-transcriber

**Design spec.** No MCP server exists yet.

- **Proposed server:** `discord-transcriber`
- **Transport:** stdio
- **Backs onto:** `webapp/server.py` routes and the `analyse/` modules

## Why this repo wants one

The output is the point: speaker-attributed transcripts of hours-long sessions.
Asking questions of those — "when did the party first mention the artefact",
"summarise session 12", "who talked to the NPC" — is a text-corpus job, and
that is what an MCP server should expose.

Recording and transcription are the opposite: long-running GPU work, driven
from a machine that has to be the one with the RTX card.

## Tools — reading

| Tool | Params | Returns | Backs onto |
|---|---|---|---|
| `list_sessions` | — | recorded sessions with dates and status | `GET /api/sessions` |
| `get_session` | `sid` | one session: tracks, transcript state, metadata | `GET /api/sessions/<sid>` |
| `get_transcript` | `sid`, `format?` (`md`\|`json`\|`vtt`) | the speaker-tagged transcript | the merged transcript on disk |
| `search_transcripts` | `query`, `sid?`, `speaker?` | matching lines with session + timestamp | new — reads the merged JSON |
| `list_entities` | `sid` | extracted entities | `analyse/ner.py` |
| `get_summary` | `sid` | the recap, if generated | `analyse/summarise.py` output |

`search_transcripts` is the one that doesn't exist yet and is the whole reason
to build the server. Across a campaign's worth of sessions, grep-with-speaker-
and-timestamp is the query everyone actually wants.

## Tools — running the pipeline, start/poll only

| Tool | Params | Returns | Backs onto |
|---|---|---|---|
| `start_transcribe` | `sid` | accepted | `POST /api/sessions/<sid>/transcribe` |
| `start_summarise` | `sid` | accepted | `POST /api/sessions/<sid>/summarise` |
| `job_status` | `sid` | what stage this session is at | `GET /api/sessions/<sid>` |

**Never blocking.** WhisperX `large-v3` fp16 on an 8 GB RTX 2080 SUPER takes
substantially longer than any sane tool timeout, per track, and a session has
one track per player. Start and poll, or don't expose it.

## Resources

| URI | Contents |
|---|---|
| `transcriber://sessions` | session list with status |
| `transcriber://transcript/{sid}` | one merged transcript |

## What must NOT be a tool

- **`POST /api/mic/start`, `/api/mic/chunk/<sid>`, `/api/mic/stop/<sid>`.**
  These start a live microphone recording. A tool that can turn on a mic is not
  something to hand an autonomous agent, whatever the intent.
- **The recorder bot's Discord session.** Joining a voice channel records real
  people. Consent is a human act; it cannot be delegated to a model.
- **`POST /api/sessions/<sid>/meta`.** Session metadata is the index into a
  campaign's history — cheap to corrupt, tedious to reconstruct.
- **`POST /api/vtt/pull-all`.** Bulk operation across every session.

## Privacy note the spec has to carry

These transcripts are recordings of identifiable people talking, stored per
speaker. Any tool returning transcript text is returning personal data about
players who consented to being recorded for a game, not to being fed to a
model. Keep the server local (stdio, localhost), and do not add a tool that
uploads a transcript anywhere.

## Implementation note

`analyse/providers.py` already implements a multi-provider LLM chain with
fallback. If a summarise tool is added, it should call through that chain
rather than picking a provider — one place decides which model runs.
