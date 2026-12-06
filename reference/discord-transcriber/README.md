# discord-transcriber

Self-hosted pipeline to record a Discord D&D/TTRPG session as **per-player audio**
and turn it into a **speaker-attributed master transcript** for later analysis.
Campaign-agnostic tooling — reusable for any game.

## Pipeline

```
Discord voice  ──[recorder-bot, bare Node]──>  per-player FLAC tracks (aligned, t=0 shared)
                                                          │
                                                          ▼
                                  WhisperX per track  ──>  merge by timestamp
                                                          │
                                                          ▼
                                            master transcript (.md / .json)
                                                          │
                                                          ▼
                            analyse/  ──>  recap · entities · subtitles
                                                          │
                                                          ▼
                            foundry/  ──>  aligned with in-session chat
```

Per-player tracks make speaker attribution **ground truth** (off the mic, not
guessed by a diarization model), which is the single biggest accuracy win.

## Components

| Folder | Status | What it is |
|---|---|---|
| `recorder-bot/` | **built, DAVE working** | `@discordjs/voice` 0.19.2 + `@snazzah/davey` 0.1.12 bot. One continuous, silence-padded, time-aligned FLAC per speaker. Runs bare on Node 20+ (Docker abandoned for voice-UDP reasons). Needs `ffmpeg` on PATH for the finalize step. See its README. |
| `transcribe/` | **built, GPU-verified** | `transcribe.py` (per-track WhisperX `large-v3` fp16, VAD-gated, no diarization) + `merge_transcripts.py` (per-track JSON → one chronological, speaker-tagged transcript) + `clean.py`. See its README. |
| `webapp/` | **built** | Flask control panel on **http://localhost:5001** — browse recorded sessions, kick off transcribe / VTT / clean / summarise per session, edit session metadata, and record straight from a mic. `webapp/server.py`. |
| `analyse/` | **built** | Post-transcript analysis: `summarise.py` (LLM recap), `ner.py` (entity extraction), `srt.py` (subtitles), `pipeline.py` (runs them in order), `providers.py` (multi-provider LLM chain with fallback). |
| `foundry/` | **built** | Foundry VTT bridge — `discover_sessions.cjs` and `ingest_chat.cjs` pull in-session chat log so the transcript can be aligned with what happened at the table. |

## Target environment

Single Windows PC (the one with the GPU) runs both halves:

- **Recorder:** bare Node 20+ (Docker was abandoned — Docker Desktop's UDP NAT
  breaks Discord voice on Windows). `@discordjs/voice` 0.19.2 (the DAVE
  fix — see [`ISSUES.md`](ISSUES.md) history). Writes to
  `recorder-bot/recordings/`. Requires `ffmpeg` on PATH.
- **Transcription:** same PC, RTX 2080 SUPER (8 GB) → WhisperX `large-v3` fp16,
  reading straight from that recordings folder. Needs a dedicated Python
  3.11/3.12 venv (system Python 3.14 is too new for the ML wheels) and ffmpeg on
  PATH.

Because both halves share the box, there's no network file handoff between them.

The **webapp** runs on the same PC and is the front door to all of it:

```powershell
cd H:\GitHub\discord-transcriber\webapp
pip install -r requirements.txt
python server.py            # -> http://localhost:5001
```

See [`ROADMAP.md`](ROADMAP.md) for the plan and phase status,
`recorder-bot/README.md` and `transcribe/README.md` for setup, and
[`ISSUES.md`](ISSUES.md) for live task tracking.

## MCP

No MCP server yet. [MCP.md](MCP.md) specs the one this repo should have.
