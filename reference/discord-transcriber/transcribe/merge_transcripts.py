#!/usr/bin/env python3
"""Merge per-track WhisperX JSON into one chronological, speaker-tagged transcript.

Input: the per-track JSON files written by `transcribe.py` (one per player), each
already tagged with its speaker. Because every track shares a common t=0 (the
recorder silence-pads them to equal length), segment timestamps are directly
comparable across players — so merging is just: pool all segments, sort by start
time, and emit.

Pure standard library: this runs anywhere, no GPU / ML deps. Handy for
re-merging (e.g. after renaming a speaker) without paying for re-transcription.

Usage:
    python merge_transcripts.py <session_dir>            # reads <dir>/transcript/*.json
    python merge_transcripts.py <session_dir>/transcript # or point straight at the JSON
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def fmt_ts(seconds: float) -> str:
    """Seconds -> HH:MM:SS."""
    s = int(round(seconds))
    h, rem = divmod(s, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}"


def load_tracks(json_dir: Path) -> list[dict]:
    """Load every per-track JSON in a directory (skips master.json)."""
    tracks = []
    for p in sorted(json_dir.glob("*.json")):
        if p.name == "master.json":
            continue
        with p.open(encoding="utf-8") as f:
            data = json.load(f)
        if "segments" not in data:
            print(f"  skip {p.name}: no 'segments' key", file=sys.stderr)
            continue
        tracks.append(data)
    return tracks


def collect_segments(tracks: list[dict]) -> list[dict]:
    """Flatten all tracks into one list of {speaker, start, end, text}, sorted."""
    segments: list[dict] = []
    for t in tracks:
        speaker = t.get("speaker") or "unknown"
        for seg in t["segments"]:
            text = (seg.get("text") or "").strip()
            if not text:
                continue
            segments.append({
                "speaker": speaker,
                "start": float(seg.get("start", 0.0)),
                "end": float(seg.get("end", seg.get("start", 0.0))),
                "text": text,
            })
    # Sort by start time; tie-break on end so a shorter interjection sorts first.
    segments.sort(key=lambda s: (s["start"], s["end"]))
    return segments


def write_markdown(path: Path, session: str, segments: list[dict], speakers: list[str]) -> None:
    """Readable transcript. Consecutive segments from the same speaker are merged
    onto one line so a normal back-and-forth reads naturally."""
    duration = max((s["end"] for s in segments), default=0.0)
    lines = [
        f"# Session transcript — {session}",
        "",
        f"_~{duration / 60:.1f} min · {len(speakers)} speaker(s) · {len(segments)} segments_",
        "",
        f"Speakers: {', '.join(speakers) if speakers else '(none)'}",
        "",
        "---",
        "",
    ]

    cur_speaker: str | None = None
    cur_start: float = 0.0
    cur_text: list[str] = []

    def flush() -> None:
        if cur_speaker is not None and cur_text:
            lines.append(f"**[{fmt_ts(cur_start)}] {cur_speaker}:** {' '.join(cur_text)}")
            lines.append("")

    for seg in segments:
        if seg["speaker"] != cur_speaker:
            flush()
            cur_speaker = seg["speaker"]
            cur_start = seg["start"]
            cur_text = [seg["text"]]
        else:
            cur_text.append(seg["text"])
    flush()

    path.write_text("\n".join(lines), encoding="utf-8")


def merge(json_dir: Path, session: str | None = None) -> dict:
    tracks = load_tracks(json_dir)
    if not tracks:
        raise SystemExit(f"No per-track JSON found in {json_dir}")

    segments = collect_segments(tracks)
    speakers = sorted({t.get("speaker") or "unknown" for t in tracks})
    session = session or json_dir.parent.name or json_dir.name
    duration = max((s["end"] for s in segments), default=0.0)

    master = {
        "session": session,
        "duration_sec": round(duration, 2),
        "speakers": speakers,
        "segment_count": len(segments),
        "segments": segments,
    }

    md_path = json_dir / "master.md"
    json_path = json_dir / "master.json"
    write_markdown(md_path, session, segments, speakers)
    json_path.write_text(json.dumps(master, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"Merged {len(tracks)} track(s), {len(segments)} segments -> {md_path}")
    return master


def resolve_json_dir(target: Path) -> Path:
    """Accept either a session dir (look in ./transcript) or the transcript dir itself."""
    if (target / "transcript").is_dir():
        return target / "transcript"
    return target


def main() -> None:
    ap = argparse.ArgumentParser(description="Merge per-track WhisperX JSON into a master transcript.")
    ap.add_argument("session_dir", type=Path, help="Session folder (or its transcript/ subfolder).")
    ap.add_argument("--session", default=None, help="Override the session label in the output.")
    args = ap.parse_args()

    json_dir = resolve_json_dir(args.session_dir)
    merge(json_dir, session=args.session)


if __name__ == "__main__":
    main()
