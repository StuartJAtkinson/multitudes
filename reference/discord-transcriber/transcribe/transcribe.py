#!/usr/bin/env python3
"""Transcribe a recorder-bot session folder into a speaker-attributed transcript.

Each FLAC in the session folder is ONE speaker, full session length, aligned to a
shared t=0 (see ../recorder-bot). That property is what makes this step simple
and accurate:

  1. Run WhisperX (default large-v3, fp16) on each track independently. WhisperX
     runs VAD first, so the long silence-padding between a player's lines is
     skipped — no hallucinated speech over the quiet, and no GPU time wasted on
     it. No diarization is needed: each track is already a single speaker.
  2. Tag every segment with that track's speaker (parsed from the filename) and
     merge by timestamp into one chronological master transcript.

Speaker name comes from the recorder's filename pattern: NN-<username>-<userId>.

Usage:
    python transcribe.py <session_dir>
        [--model large-v3] [--language en] [--compute-type float16]
        [--batch-size 8] [--device cuda] [--no-merge] [--overwrite]

Outputs under <session_dir>/transcript/:
    01-sean.json ...           per-track segments (one speaker each)
    master.md, master.json     merged, chronological, speaker-tagged

Tuning for an 8 GB card (e.g. RTX 2080 SUPER): large-v3 fp16 fits, but if you hit
CUDA OOM, lower --batch-size (8 -> 4), or use --compute-type int8 as a fallback.
"""

from __future__ import annotations

import argparse
import gc
import json
import re
import sys
from pathlib import Path

import merge_transcripts

AUDIO_EXTS = {".flac", ".wav", ".mp3", ".m4a", ".ogg"}
# Recorder pattern: NN-<username>-<userId>.<ext>   (username may contain '-')
# Cleaned tracks add a `-clean` suffix that we strip before parsing.
NAME_RE = re.compile(r"^(?P<idx>\d+)-(?P<name>.+)-(?P<uid>\d+)(-clean)?$")


def parse_speaker(path: Path) -> tuple[str, str]:
    """(speaker, user_id) from the filename; sensible fallback for ad-hoc names."""
    m = NAME_RE.match(path.stem)
    if m:
        return m.group("name"), m.group("uid")
    return path.stem, ""


def find_audio(session_dir: Path) -> list[Path]:
    # Prefer the cleaned version when clean.py has run; otherwise use the raw
    # track. Each raw track has exactly one matching `*-clean.flac` in clean/,
    # so we substitute in-place rather than appending.
    raw = [p for p in session_dir.iterdir()
           if p.is_file() and p.suffix.lower() in AUDIO_EXTS and "-clean" not in p.stem]
    cleaned_dir = session_dir / "clean"
    out = []
    for p in raw:
        candidate = cleaned_dir / f"{p.stem}-clean.flac"
        out.append(candidate if candidate.is_file() else p)
    return sorted(out)


def transcribe_session(args: argparse.Namespace) -> None:
    session_dir: Path = args.session_dir
    if not session_dir.is_dir():
        raise SystemExit(f"Not a directory: {session_dir}")

    audio_files = find_audio(session_dir)
    if not audio_files:
        raise SystemExit(f"No audio tracks ({', '.join(sorted(AUDIO_EXTS))}) in {session_dir}")

    out_dir = session_dir / "transcript"
    out_dir.mkdir(exist_ok=True)

    # Import heavy deps only now, so --help works without the ML env installed.
    import torch
    import whisperx

    device = args.device
    if device == "cuda" and not torch.cuda.is_available():
        print("WARNING: CUDA not available — falling back to CPU (this will be slow).", file=sys.stderr)
        device = "cpu"
        if args.compute_type == "float16":
            args.compute_type = "int8"  # fp16 isn't supported on CPU

    print(f"Loading WhisperX model '{args.model}' ({args.compute_type}) on {device} ...")
    model = whisperx.load_model(
        args.model, device, compute_type=args.compute_type, language=args.language,
    )

    align_cache: dict[str, tuple] = {}  # language_code -> (model_a, metadata)

    def get_align(lang: str):
        if lang not in align_cache:
            align_cache[lang] = whisperx.load_align_model(language_code=lang, device=device)
        return align_cache[lang]

    print(f"{len(audio_files)} track(s) to transcribe.\n")
    for path in audio_files:
        speaker, uid = parse_speaker(path)
        out_path = out_dir / f"{path.stem}.json"
        if out_path.exists() and not args.overwrite:
            print(f"= {path.name}: cached ({out_path.name}); use --overwrite to redo.")
            continue

        print(f">> {path.name}  (speaker: {speaker})")
        audio = whisperx.load_audio(str(path))
        result = model.transcribe(audio, batch_size=args.batch_size)
        lang = result.get("language", args.language or "en")

        segments = result.get("segments", [])
        if segments:
            model_a, metadata = get_align(lang)
            aligned = whisperx.align(
                segments, model_a, metadata, audio, device, return_char_alignments=False,
            )
            segments = aligned.get("segments", segments)
        else:
            print(f"   (no speech detected on this track)")

        slim = [
            {"start": float(s.get("start", 0.0)),
             "end": float(s.get("end", s.get("start", 0.0))),
             "text": (s.get("text") or "").strip()}
            for s in segments if (s.get("text") or "").strip()
        ]
        out_path.write_text(json.dumps({
            "track": path.name,
            "speaker": speaker,
            "user_id": uid,
            "language": lang,
            "segments": slim,
        }, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"   {len(slim)} segment(s) -> {out_path.name}")

        # Keep VRAM from fragmenting across a long table of tracks.
        gc.collect()
        if device == "cuda":
            torch.cuda.empty_cache()

    print()
    if args.no_merge:
        print("Skipping merge (--no-merge). Run merge_transcripts.py when ready.")
    else:
        merge_transcripts.merge(out_dir, session=session_dir.name)


def main() -> None:
    ap = argparse.ArgumentParser(
        description="WhisperX per-track transcription + timestamp merge for recorder-bot sessions.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    ap.add_argument("session_dir", type=Path, help="Folder of per-player tracks from the recorder.")
    ap.add_argument("--model", default="large-v3", help="WhisperX/Whisper model name.")
    ap.add_argument("--language", default=None, help="Force language (e.g. en) to skip per-track detection.")
    ap.add_argument("--compute-type", default="float16", help="float16 | int8 (int8 = lower VRAM, slight quality cost).")
    ap.add_argument("--batch-size", type=int, default=8, help="Lower this if you hit CUDA OOM.")
    ap.add_argument("--device", default="cuda", help="cuda | cpu.")
    ap.add_argument("--no-merge", action="store_true", help="Transcribe only; don't write master transcript.")
    ap.add_argument("--overwrite", action="store_true", help="Re-transcribe tracks that already have JSON.")
    args = ap.parse_args()
    transcribe_session(args)


if __name__ == "__main__":
    main()
