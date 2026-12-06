# Transcribe (WhisperX per-track → master transcript)

Turns a recorder-bot session folder (one aligned FLAC per player) into a single
**chronological, speaker-attributed transcript**.

Because each track is one speaker and all tracks share a common `t=0`, this step
is both simple and accurate: transcribe each track on its own (no diarization
guessing), then merge segments by timestamp. WhisperX runs VAD first, so the long
silence-padding between a player's lines is skipped — no hallucinated text over
the quiet, no wasted GPU time.

```
recorder-bot output/                       transcribe/
  2026-06-17T19-00-00/                        transcript/
    01-sean-123…​.flac      ── WhisperX ──>      01-sean-123….json   (one speaker)
    02-tom-234…​.flac        per track            02-tom-234….json
    03-dm-345…​.flac                              master.md   ← read this
                                                 master.json ← machine-readable
```

## Setup (Windows PC with the RTX 2080 SUPER)

System Python 3.14 is too new for the ML wheels — use a dedicated **Python 3.11**
venv. Install it if needed: `winget install Python.Python.3.11`.

```powershell
# from this transcribe/ folder
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1

# 1) whisperx (pulls in torch 2.8.0 CPU build first)
pip install -r requirements.txt

# 2) FORCE the CUDA build — whisperx's deps pull cpu-only torch by default
#    (cu128 matches CUDA 13.x driver; RTX 2080 SUPER verified working)
pip install "torch==2.8.0+cu128" "torchaudio==2.8.0+cu128" ^
    --index-url https://download.pytorch.org/whl/cu128 --force-reinstall

# verify GPU is visible
python -c "import torch; print(torch.cuda.get_device_name(0))"
```

Also needs **ffmpeg on PATH** (WhisperX shells out to it to decode the FLACs).
Check with `ffmpeg -version`.

## Run

```powershell
python transcribe.py "X:\path\to\2026-06-17T19-00-00"
```

That transcribes every track, then writes `transcript/master.md` + `master.json`
inside the session folder. First run downloads the `large-v3` weights (~3 GB),
cached after that.

### If you hit CUDA out-of-memory on the 8 GB card
Lower the batch size, then fall back to int8 if needed:
```powershell
python transcribe.py "<session>" --batch-size 4
python transcribe.py "<session>" --compute-type int8     # lower VRAM, slight quality cost
```

### Other useful flags
- `--language en` — skip per-track language detection (a bit faster, more robust).
- `--no-merge` — transcribe only; merge later.
- `--overwrite` — re-transcribe tracks that already have JSON (otherwise cached).

## Re-merge without re-transcribing

The GPU step is the expensive part and its per-track JSON is cached. To rebuild
the master transcript (e.g. after renaming a speaker file), just re-run the merge
— pure stdlib, no GPU:

```powershell
python merge_transcripts.py "X:\path\to\2026-06-17T19-00-00"
```

## Testing it without a full session

You don't need Discord or the GPU to sanity-check the merge: drop a couple of
hand-written per-track JSON files into a `transcript/` folder (shape:
`{"speaker": "...", "segments": [{"start": 1.0, "end": 2.0, "text": "..."}]}`)
and run `merge_transcripts.py` on it. For an end-to-end audio test, point
`transcribe.py` at any folder of audio files named `NN-<name>-<id>.flac`.

## Tests

`tests/test_merge_overlap.py` is a stdlib-only smoke test (no GPU/ML env) for the
core claim: two speakers talking over each other interleave correctly by
timestamp. Run it after touching the merge logic:

```powershell
python tests/test_merge_overlap.py     # standalone
python -m pytest tests/ -q             # or under pytest
```

## Output shape

`master.json`:
```json
{
  "session": "2026-06-17T19-00-00",
  "duration_sec": 10942.3,
  "speakers": ["dm", "sean", "tom"],
  "segment_count": 1240,
  "segments": [
    {"speaker": "sean", "start": 83.2, "end": 86.1, "text": "We head north out of town."}
  ]
}
```

`master.md` is the same data as a readable script, consecutive lines from one
speaker grouped together:
```
**[00:01:23] sean:** We head north out of town.
**[00:01:31] tom:** Wait — did anyone grab the rope?
```

In-character / NPC attribution on the DM track is **not** done here; that happens
later in analysis against the campaign's entity registry.
```
