#!/usr/bin/env python3
"""Smoke test: two speakers talking over each other must interleave by timestamp.

The whole pipeline rests on the claim that, because tracks share a common t=0,
merging by start time reconstructs the real back-and-forth — even when speech
overlaps. This fixture exercises exactly that. Bob cuts in *before* Alice starts,
and Bob's second line lands *inside* the time span of Alice's first line (a true
overlap, not just adjacency). Sorting by start time must still produce:

    bob → alice → bob → alice

Pure stdlib; runs without the GPU/ML env. Run directly (`python test_merge_overlap.py`)
or under pytest.
"""

from __future__ import annotations

import shutil
import sys
from pathlib import Path

# Make the transcribe/ package importable whether run from here or via pytest.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import merge_transcripts  # noqa: E402

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "two-speaker-overlap"


def _run_merge(tmp_path: Path) -> dict:
    """Copy the fixture's per-track JSON to a temp dir and merge there, so the
    committed fixture never accumulates generated master.* files."""
    transcript = tmp_path / "transcript"
    transcript.mkdir(parents=True)
    for j in (FIXTURE / "transcript").glob("*.json"):
        shutil.copy(j, transcript / j.name)
    return merge_transcripts.merge(transcript, session="two-speaker-overlap")


def test_overlapping_speech_interleaves_by_start(tmp_path: Path) -> None:
    master = _run_merge(tmp_path)

    order = [s["speaker"] for s in master["segments"]]
    assert order == ["bob", "alice", "bob", "alice"], order

    # Bob's interjection (11.5) genuinely overlaps Alice's first line (10.0–13.0).
    alice_first = master["segments"][1]
    bob_second = master["segments"][2]
    assert alice_first["start"] < bob_second["start"] < alice_first["end"]

    assert master["speakers"] == ["alice", "bob"]      # sorted, deduped
    assert master["segment_count"] == 4

    # In the readable transcript, Alice's two non-adjacent lines must NOT be glued
    # together — Bob speaks between them, so there are two distinct "alice:" lines.
    md = (tmp_path / "transcript" / "master.md").read_text(encoding="utf-8")
    assert md.count("alice:**") == 2, md
    assert md.count("bob:**") == 2, md


if __name__ == "__main__":
    import tempfile

    with tempfile.TemporaryDirectory() as d:
        test_overlapping_speech_interleaves_by_start(Path(d))
    print("OK: two-speaker overlap interleaves correctly.")
