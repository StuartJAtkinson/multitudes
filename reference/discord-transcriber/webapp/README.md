# Session dashboard

Browse recorder-bot sessions (summary, timeline, transcript, per-speaker audio),
trigger transcribe+summarise on demand, and record a standalone mic session
independent of Discord.

Nothing here runs automatically — transcription/summary only happens when you
click **Transcribe** or **Summarise** on a session's row. Discord's `/stop` no longer auto-transcribes either (it kept
failing silently); this dashboard is now the one intentional trigger for both.

## Setup

```bash
cd webapp
pip install -r requirements.txt
```

Reads `../recorder-bot/.env` directly (same `OUTPUT_DIR`, same LLM provider
keys) — no separate `.env` needed here.

## Run

```bash
python server.py
```

Open **http://localhost:5001/**.

## What it needs already in place

- `transcribe/.venv` (the WhisperX venv) — used to run `transcribe.py` and
  `analyse/pipeline.py`, same as recorder-bot did.
- `ffmpeg` on PATH — used to convert a recorded mic session (webm/opus) to the
  FLAC `transcribe.py` expects.
