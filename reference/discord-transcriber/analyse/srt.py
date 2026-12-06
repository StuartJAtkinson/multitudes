#!/usr/bin/env python3
"""Write a merged SRT subtitle file from a master.json transcript.

Usage:
    python srt.py <session_dir>           # reads <dir>/transcript/master.json
    python srt.py <dir>/transcript/master.json
    python srt.py --input <path> --output <path>

SRT format:
    1
    00:00:02,000 --> 00:00:05,000
    stuartjatkinson: Hello world

Consecutive segments from the same speaker are merged into one subtitle block.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def sec_to_srt_time(seconds: float) -> str:
    """Seconds -> SRT timestamp: HH:MM:SS,mmm"""
    total_ms = int(round(seconds * 1000))
    h, rem = divmod(total_ms, 3600 * 1000)
    m, rem = divmod(rem, 60 * 1000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def load_master(path: Path) -> dict:
    with path.open(encoding="utf-8") as f:
        return json.load(f)


def resolve_input(target: Path) -> tuple[Path, Path]:
    """Returns (json_path, session_name). Accepts session dir, transcript dir, or file."""
    if target.is_dir():
        json_path = target / "transcript" / "master.json"
        session = target.name
    elif target.name == "master.json":
        json_path = target
        session = target.parent.name
    else:
        json_path = target
        session = target.stem
    return json_path, session


def build_blocks(segments: list[dict]) -> list[tuple[str, str, str]]:
    """Merge consecutive same-speaker segments into (start, end, text) blocks."""
    blocks = []
    cur_speaker = None
    cur_start = 0.0
    cur_end = 0.0
    cur_texts = []

    for seg in segments:
        spk = seg.get("speaker", "unknown")
        start = float(seg.get("start", 0.0))
        end = float(seg.get("end", start))
        text = (seg.get("text") or "").strip()
        if not text:
            continue

        if spk == cur_speaker and start - cur_end < 2.0:
            # Continue block
            cur_end = end
            cur_texts.append(text)
        else:
            # Flush previous
            if cur_speaker is not None and cur_texts:
                blocks.append((cur_start, cur_end, f"{cur_speaker}: {' '.join(cur_texts)}"))
            # Start new
            cur_speaker = spk
            cur_start = start
            cur_end = end
            cur_texts = [text]

    # Flush last
    if cur_speaker is not None and cur_texts:
        blocks.append((cur_start, cur_end, f"{cur_speaker}: {' '.join(cur_texts)}"))

    return blocks


def write_srt(blocks: list[tuple[str, str, str]], output: Path) -> None:
    lines = []
    for i, (start, end, text) in enumerate(blocks, 1):
        lines.append(str(i))
        lines.append(f"{sec_to_srt_time(start)} --> {sec_to_srt_time(end)}")
        lines.append(text)
        lines.append("")
    output.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {len(blocks)} subtitle block(s) -> {output}")


def main() -> None:
    ap = argparse.ArgumentParser(description="Write merged SRT from master.json.")
    ap.add_argument("target", type=Path, help="Session dir, transcript dir, or master.json path.")
    ap.add_argument("--input", dest="input_path", type=Path, default=None,
                    help="Explicit master.json path (overrides target).")
    ap.add_argument("--output", type=Path, default=None,
                    help="Output .srt path. Default: <target>/summary/<session>.srt.")
    args = ap.parse_args()

    if args.input_path:
        json_path = args.input_path
        session = json_path.parent.name
    else:
        json_path, session = resolve_input(args.target)

    if not json_path.exists():
        raise SystemExit(f"master.json not found: {json_path}")

    data = load_master(json_path)
    segments = data.get("segments", [])
    if not segments:
        raise SystemExit("No segments in master.json")

    if args.output:
        output = args.output
    else:
        # Write beside the session: <session_dir>/summary/<session>.srt
        summary_dir = json_path.parent.parent / "summary"
        summary_dir.mkdir(exist_ok=True)
        output = summary_dir / f"{session}.srt"

    write_srt(build_blocks(segments), output)


if __name__ == "__main__":
    main()
