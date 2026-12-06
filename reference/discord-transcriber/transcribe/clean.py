#!/usr/bin/env python3
"""Clean a recorder-bot session folder by gating consistent low-level noise.

For each FLAC track, estimate the noise floor from quiet stretches, then apply
an ffmpeg `agate` so anything below the gate is attenuated. Writes
`NN-<name>-<uid>-clean.flac` next to the original; Transcribe prefers these
when present.

Why gate and not RNNoise/spectral subtraction: the noise in a Discord voice
channel is usually mic hiss / keyboard / AC hum — broadband, near-constant,
and below speech level. A gate kills it cleanly when nobody's talking without
risking spectral artefacts mid-speech. RNNoise is better for variable noise
(door slams, dog barks) but the model isn't bundled and we're not trying to
outdo WhisperX here.

Usage:
    python clean.py <session_dir> [--overwrite]
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

AUDIO_EXTS = {".flac", ".wav", ".mp3", ".m4a", ".ogg"}
# Match both raw `01-alice-111.flac` and already-cleaned `01-alice-111-clean.flac`.
CLEAN_SUFFIX = "-clean"
NAME_RE = re.compile(r"^(?P<idx>\d+)-(?P<name>.+)-(?P<uid>\d+)(-clean)?$")


def ffmpeg_or_die() -> str:
    ff = shutil.which("ffmpeg")
    if not ff:
        raise SystemExit("ffmpeg not found on PATH")
    return ff


def measure_noise_floor_db(ffmpeg: str, src: Path) -> float | None:
    """Estimate noise floor in dBFS over silent stretches. Returns None on failure."""
    # silencedetect prints lines like "[silencedetect @ ...] silence_end: 12.345 | silence_duration: 3.2"
    # We pull silence_duration values, then take the median as a stable proxy for the floor.
    # The output streams to stderr; -f null + -vn avoids writing anything. -t 30 caps work on long tracks.
    try:
        r = subprocess.run(
            [ffmpeg, "-hide_banner", "-i", str(src), "-vn", "-f", "null", "-t", "120"],
            capture_output=True, text=True, timeout=60,
        )
    except subprocess.TimeoutExpired:
        return None
    durations = []
    for line in r.stderr.splitlines():
        # Match "silence_duration: 3.21" — seconds, e.g. "3.21" or "0.5"
        m = re.search(r"silence_duration:\s*(-?\d+\.\d+)", line)
        if m:
            durations.append(float(m.group(1)))
    if not durations:
        return None
    durations.sort()
    return durations[len(durations) // 2]  # median


def gate_track(ffmpeg: str, src: Path, dst: Path, threshold_db: float) -> None:
    """Apply a soft gate. threshold_db is the absolute dBFS cut-off; range_ db is
    how much headroom the gate leaves before fully opening. floor_db is where
    anything below the threshold gets squashed to (so silence isn't pure digital
    black, which some decoders handle oddly)."""
    # ffmpeg's `agate` filter: threshold is in dB, attack/release in ms.
    # Threshold = noise floor + small headroom. -45dB is the default floor.
    threshold = max(-60.0, threshold_db)
    subprocess.run(
        [ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
         "-i", str(src),
         "-af", f"highpass=f=80,agate=threshold={threshold:.1f}dB:ratio=8:attack=2:release=80:makeup=1",
         "-c:a", "flac", str(dst)],
        check=True,
    )


def clean_session(args: argparse.Namespace) -> None:
    ffmpeg = ffmpeg_or_die()
    session_dir: Path = args.session_dir
    if not session_dir.is_dir():
        raise SystemExit(f"Not a directory: {session_dir}")

    raw_tracks = sorted(p for p in session_dir.iterdir()
                        if p.is_file() and p.suffix.lower() in AUDIO_EXTS
                        and CLEAN_SUFFIX not in p.stem)
    if not raw_tracks:
        raise SystemExit(f"No raw audio tracks in {session_dir}")

    out_dir = session_dir / "clean"
    out_dir.mkdir(exist_ok=True)

    print(f"{len(raw_tracks)} track(s) to clean.\n")
    measurements: list[dict] = []
    for src in raw_tracks:
        if not NAME_RE.match(src.stem):
            print(f"= {src.name}: skipped (name doesn't match NN-name-uid pattern)")
            continue
        dst = out_dir / f"{src.stem}{CLEAN_SUFFIX}.flac"
        if dst.exists() and not args.overwrite:
            print(f"= {src.name}: cached ({dst.name}); use --overwrite to redo.")
            continue

        floor = measure_noise_floor_db(ffmpeg, src)
        # If we couldn't measure, fall back to a sensible default — most Discord
        # voice mics hover around -50dB. Loud enough not to silence real speech.
        threshold_db = (floor + 6.0) if floor is not None else -45.0
        threshold_db = max(-55.0, min(-25.0, threshold_db))  # keep it sane

        print(f">> {src.name}  floor={floor if floor is not None else '?'}dB  threshold={threshold_db:.1f}dB")
        gate_track(ffmpeg, src, dst, threshold_db)
        measurements.append({"track": src.name, "noise_floor_db": floor, "threshold_db": threshold_db})
        print(f"   -> {dst.name}")

    (out_dir / "clean.json").write_text(
        json.dumps({"tracks": measurements}, indent=2), encoding="utf-8",
    )
    print("\nDone. Transcribe will pick up *-clean.flac from clean/ automatically.")


def main() -> None:
    ap = argparse.ArgumentParser(
        description="Gate low-level noise on every track in a session folder.",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    ap.add_argument("session_dir", type=Path, help="Folder of per-player tracks from the recorder.")
    ap.add_argument("--overwrite", action="store_true", help="Re-clean tracks that already have *-clean.flac.")
    args = ap.parse_args()
    clean_session(args)


if __name__ == "__main__":
    main()
