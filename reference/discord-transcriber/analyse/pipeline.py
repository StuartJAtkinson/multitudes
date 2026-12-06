#!/usr/bin/env python3
"""Pipeline: transcribe → SRT → NER → LLM summary.

Orchestrates the full analyse stage:
    srt.py  →  ner.py  →  summarise.py

Each step is independent and idempotent — re-running overwrites that step's output
only, so a failure mid-pipeline can be retried from the failed step.

Usage:
    python pipeline.py <session_dir>       # full pipeline
    python pipeline.py <session_dir> --from srt  # skip to srt step
    python pipeline.py <session_dir> --from ner  # skip to ner step
    python pipeline.py <session_dir> --from summarise  # skip to summarise step
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).parent


def run(name: str, script: Path, args: list[str]) -> None:
    print(f"\n[{name}] {' '.join(str(a) for a in args)}")
    result = subprocess.run([sys.executable, str(script)] + args, cwd=SCRIPT_DIR)
    if result.returncode != 0:
        raise SystemExit(f"[{name}] failed (exit {result.returncode})")
    print(f"[{name}] done")


def main() -> None:
    ap = argparse.ArgumentParser(description="Full analyse pipeline: SRT → NER → summarise.")
    ap.add_argument("session_dir", type=Path, help="Session folder (contains transcript/master.json).")
    ap.add_argument("--from", dest="from_step", default="srt",
                    choices=["srt", "ner", "summarise"],
                    help="Start from this step (skip earlier ones).")
    ap.add_argument("--skip-srt", action="store_true", help="Skip SRT generation.")
    ap.add_argument("--skip-ner", action="store_true", help="Skip NER extraction.")
    ap.add_argument("--skip-summarise", action="store_true", help="Skip LLM summarisation.")
    args = ap.parse_args()

    # Sub-steps run with cwd=SCRIPT_DIR, so a caller-relative path must be
    # made absolute here or the steps can't find it.
    session = args.session_dir.resolve()
    if not session.is_dir():
        raise SystemExit(f"Not a directory: {session}")

    master_json = session / "transcript" / "master.json"
    if not master_json.exists():
        raise SystemExit(f"master.json not found at {master_json} — run transcribe.py first.")

    steps = ["srt", "ner", "summarise"]
    start_from = steps.index(args.from_step)

    if not args.skip_srt and start_from <= steps.index("srt"):
        run("srt", SCRIPT_DIR / "srt.py", [str(session)])

    if not args.skip_ner and start_from <= steps.index("ner"):
        run("ner", SCRIPT_DIR / "ner.py", [str(session)])

    if not args.skip_summarise and start_from <= steps.index("summarise"):
        run("summarise", SCRIPT_DIR / "summarise.py", [str(session)])

    print("\n[pipeline] All done. Outputs in:")
    print(f"  {session / 'summary'}")


if __name__ == "__main__":
    main()
