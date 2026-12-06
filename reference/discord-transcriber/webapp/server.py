#!/usr/bin/env python3
"""Session dashboard: browse recorder-bot sessions, trigger transcribe+analyse
on demand, and record a standalone mic session outside of Discord entirely.

Reads/writes the SAME recordings folder recorder-bot uses (OUTPUT_DIR), so a
Discord session and a browser-mic session show up side by side. Transcribe
(transcribe.py) and Summarise (analyse/pipeline.py) are separate, intentional
steps — nothing here auto-runs on its own, and a failed summary doesn't hide
a transcript that already succeeded.

Run:  python server.py   ->  http://localhost:5001/
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path

from flask import Flask, abort, jsonify, request, send_file

REPO_ROOT = Path(__file__).resolve().parent.parent


def load_env_file(path: Path) -> None:
    # ponytail: reuse recorder-bot's own .env (same secrets, same OUTPUT_DIR)
    # instead of a second file to keep in sync. No python-dotenv dependency
    # needed for "KEY=VALUE per line".
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip())


load_env_file(REPO_ROOT / "recorder-bot" / ".env")

# recorder-bot used to set this per-spawn from its /llm-order default before
# handing off to analyse/pipeline.py; without it, summarise.py's own fallback
# (analyse/summarise.py DEFAULT_PROVIDERS) is missing minimax and skips it
# entirely even when a valid MINIMAX_API_KEY is configured.
os.environ.setdefault("PROVIDERS", "minimax,anthropic,openrouter,groq,google")

OUTPUT_DIR = Path(os.environ.get("OUTPUT_DIR", "./recordings"))
if not OUTPUT_DIR.is_absolute():
    # A relative OUTPUT_DIR in recorder-bot/.env is relative to recorder-bot's
    # own cwd (it's launched from there), not this server's cwd.
    OUTPUT_DIR = (REPO_ROOT / "recorder-bot" / OUTPUT_DIR).resolve()
PORT = int(os.environ.get("PORT", "5001"))
TRANSCRIBE_PYTHON = os.environ.get(
    "TRANSCRIBE_PYTHON", str(REPO_ROOT / "transcribe" / ".venv" / "Scripts" / "python.exe")
)
ANALYSE_PYTHON = os.environ.get("ANALYSE_PYTHON", TRANSCRIBE_PYTHON)
TRANSCRIBE_SCRIPT = REPO_ROOT / "transcribe" / "transcribe.py"
CLEAN_SCRIPT = REPO_ROOT / "transcribe" / "clean.py"
PIPELINE_SCRIPT = REPO_ROOT / "analyse" / "pipeline.py"
INGEST_CHAT_SCRIPT = REPO_ROOT / "foundry" / "ingest_chat.cjs"

# VTT chat ingest is deliberately env-configured rather than reading a campaign
# file: this repo is the campaign-agnostic tool, so it knows "a world lives at
# this path" and nothing about whose campaign it is. The campaign fork supplies
# these from its own roster.json.
FOUNDRY_ROOT = os.environ.get("FOUNDRY_ROOT", "H:/FoundryVTT")
FOUNDRY_WORLD = os.environ.get("FOUNDRY_WORLD", "")

app = Flask(__name__, static_folder="static", static_url_path="")

# Transcribe, analyse and clean are independent, separately-triggerable steps:
# a failed/expensive LLM summary shouldn't hide a transcript that already
# succeeded, and a failed clean shouldn't invalidate an existing transcript.
running: set[str] = set()  # "<sid>:<step>" jobs in flight
open_mic_streams: dict[str, object] = {}  # mic session id -> open raw file handle


# ---- helpers ----------------------------------------------------------------

def read_json(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def safe_session_dir(sid: str) -> Path:
    if not sid or "/" in sid or "\\" in sid or sid in (".", ".."):
        abort(404)
    return OUTPUT_DIR / sid


def step_state(step_status: dict, done: bool, key: str) -> str:
    # Live state comes from this process's own job set. "running" on disk is
    # not trusted: a server restart kills the worker, and trusting the stale
    # status.json left sessions stuck at "running" forever.
    if key in running:
        return "running"
    if step_status.get("state") == "error":
        return "error"
    return "done" if done else "idle"


def _parse_session_id(name: str) -> tuple[str | None, str | None]:
    """Parse the directory name into (started_at_iso, source). The id is the
    ground truth for when the recording happened; meta.json's startedAt is an
    editable override that may legitimately differ (the table talk actually
    began 10 min after /join, etc.), so the gutter groups by this, the row pill
    shows the override."""
    is_mic = name.endswith("-mic")
    raw = name[:-4] if is_mic else name  # strip "-mic" only if present
    for fmt in ("%Y-%m-%dT%H-%M-%S", "%Y-%m-%dT%H-%M"):
        try:
            return (datetime.strptime(raw, fmt).isoformat(), "mic" if is_mic else "discord")
        except ValueError:
            pass
    return (None, "mic" if is_mic else "discord")


def session_summary(d: Path) -> dict:
    tracks = sorted(p.name for p in d.iterdir() if p.suffix.lower() == ".flac")
    meta = read_json(d / "meta.json") or {}
    status = read_json(d / "status.json") or {}
    has_transcript = (d / "transcript" / "master.json").exists()
    has_summary = (d / "summary" / "summary.json").exists()
    clean_dir = d / "clean"
    has_clean = clean_dir.is_dir() and any(clean_dir.glob("*-clean.flac"))
    has_vtt = (d / "transcript" / "00-foundry-chat.json").exists()
    t_status = status.get("transcribe", {})
    a_status = status.get("analyse", {})
    c_status = status.get("clean", {})
    v_status = status.get("vtt", {})
    code_at, code_source = _parse_session_id(d.name)
    source = meta.get("source") or code_source
    # How the audio was captured, which decides what the transcript can ever be:
    # "split" is one FLAC per speaker (attribution is ground truth), "app" is a
    # single mixed capture of the whole Discord client (attribution needs
    # diarization, which this pipeline deliberately doesn't do). "single" is the
    # ambiguous middle — one track, could be a solo split session or an
    # unlabelled app capture — so it's shown as-is rather than guessed. Set
    # captureMode in meta.json to override.
    capture_mode = meta.get("captureMode")
    if not capture_mode:
        if source == "mic":
            capture_mode = "mic"
        elif len(tracks) > 1:
            capture_mode = "split"
        elif len(tracks) == 1:
            capture_mode = "single"
        else:
            capture_mode = "none"
    return {
        "id": d.name,
        "source": source,
        "captureMode": capture_mode,
        # codeAt drives the date gutter (always from the dir name); startedAt/endedAt
        # are the editable window that VTT/DDB chat pulls key off.
        "codeAt": code_at,
        "startedAt": meta.get("startedAt") or code_at,
        "endedAt": meta.get("endedAt"),
        "trackCount": len(tracks),
        "hasTranscript": has_transcript,
        "hasSummary": has_summary,
        "hasClean": has_clean,
        "hasVtt": has_vtt,
        "transcribeState": step_state(t_status, has_transcript, f"{d.name}:transcribe"),
        "transcribeError": t_status.get("error"),
        "analyseState": step_state(a_status, has_summary, f"{d.name}:analyse"),
        "analyseError": a_status.get("error"),
        "cleanState": step_state(c_status, has_clean, f"{d.name}:clean"),
        "cleanError": c_status.get("error"),
        "vttState": step_state(v_status, has_vtt, f"{d.name}:vtt"),
        "vttError": v_status.get("error"),
        "vttCount": v_status.get("count"),
    }


def write_step_status(d: Path, step: str, **fields) -> None:
    status = read_json(d / "status.json") or {}
    step_status = status.get(step, {})
    step_status.update(fields)
    step_status["updatedAt"] = datetime.now(timezone.utc).isoformat()
    status[step] = step_status
    (d / "status.json").write_text(json.dumps(status, indent=2), encoding="utf-8")


def run_transcribe(sid: str) -> None:
    d = OUTPUT_DIR / sid
    try:
        write_step_status(d, "transcribe", state="running", error=None)
        r = subprocess.run(
            [TRANSCRIBE_PYTHON, str(TRANSCRIBE_SCRIPT), str(d)],
            capture_output=True, text=True,
        )
        if r.returncode != 0:
            write_step_status(d, "transcribe", state="error", error=r.stderr[-2000:])
            return
        write_step_status(d, "transcribe", state="done", error=None)
    finally:
        running.discard(f"{sid}:transcribe")


def run_analyse(sid: str) -> None:
    d = OUTPUT_DIR / sid
    try:
        write_step_status(d, "analyse", state="running", error=None)
        r = subprocess.run(
            [ANALYSE_PYTHON, str(PIPELINE_SCRIPT), str(d)],
            capture_output=True, text=True,
        )
        if r.returncode != 0:
            write_step_status(d, "analyse", state="error", error=r.stderr[-2000:])
            return
        write_step_status(d, "analyse", state="done", error=None)
    finally:
        running.discard(f"{sid}:analyse")


def run_vtt(sid: str) -> None:
    """Clip the whole VTT chat log down to this session's window.

    The window is the session's startedAt/endedAt — the same pair the row's
    Start->End pill edits — so correcting a session's bounds and re-pulling is
    how you fix a clip that caught the pre-game chatter or missed the last
    scene. endedAt is optional: ingest_chat.cjs defaults --end to now.
    """
    d = OUTPUT_DIR / sid
    try:
        write_step_status(d, "vtt", state="running", error=None)
        if not FOUNDRY_WORLD:
            write_step_status(d, "vtt", state="error",
                              error="No FOUNDRY_WORLD set. Put FOUNDRY_WORLD=<world-slug> in recorder-bot/.env")
            return
        summary = session_summary(d)
        started = summary.get("startedAt")
        if not started:
            write_step_status(d, "vtt", state="error",
                              error="Session has no start time to clip against.")
            return
        cmd = ["node", str(INGEST_CHAT_SCRIPT),
               "--world", FOUNDRY_WORLD,
               "--foundryRoot", FOUNDRY_ROOT,
               "--start", started,
               "--out", str(d)]
        if summary.get("endedAt"):
            cmd += ["--end", summary["endedAt"]]
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0:
            write_step_status(d, "vtt", state="error", error=(r.stderr or r.stdout)[-2000:])
            return
        # "Wrote 52 Foundry chat event(s) -> ..." — surface the count, because a
        # successful pull of zero events means the window is wrong, not that the
        # step failed, and those two look identical without it.
        m = re.search(r"Wrote (\d+) ", r.stdout or "")
        write_step_status(d, "vtt", state="done", error=None,
                          count=int(m.group(1)) if m else None)
    finally:
        running.discard(f"{sid}:vtt")


def run_clean(sid: str) -> None:
    d = OUTPUT_DIR / sid
    try:
        write_step_status(d, "clean", state="running", error=None)
        r = subprocess.run(
            [TRANSCRIBE_PYTHON, str(CLEAN_SCRIPT), str(d)],
            capture_output=True, text=True,
        )
        if r.returncode != 0:
            write_step_status(d, "clean", state="error", error=r.stderr[-2000:])
            return
        write_step_status(d, "clean", state="done", error=None)
    finally:
        running.discard(f"{sid}:clean")


# ---- session browsing ---------------------------------------------------

@app.get("/")
def index():
    return app.send_static_file("index.html")


@app.get("/api/sessions")
def list_sessions():
    if not OUTPUT_DIR.is_dir():
        return jsonify([])
    dirs = sorted((p for p in OUTPUT_DIR.iterdir() if p.is_dir()), reverse=True)
    return jsonify([session_summary(d) for d in dirs])


@app.get("/api/sessions/<sid>")
def session_detail(sid):
    d = safe_session_dir(sid)
    if not d.is_dir():
        abort(404)
    out = session_summary(d)
    out["tracks"] = sorted(p.name for p in d.iterdir() if p.suffix.lower() == ".flac")
    out["transcript"] = read_json(d / "transcript" / "master.json")
    out["summary"] = read_json(d / "summary" / "summary.json")
    return jsonify(out)


@app.get("/api/sessions/<sid>/audio/<fname>")
def session_audio(sid, fname):
    if "/" in fname or "\\" in fname:
        abort(404)
    d = safe_session_dir(sid)
    f = d / fname
    if not f.is_file():
        abort(404)
    return send_file(f)


@app.post("/api/sessions/<sid>/transcribe")
def session_transcribe(sid):
    d = safe_session_dir(sid)
    if not d.is_dir():
        abort(404)
    key = f"{sid}:transcribe"
    if key in running:
        return jsonify({"ok": False, "reason": "already running"}), 409
    running.add(key)
    threading.Thread(target=run_transcribe, args=(sid,), daemon=True).start()
    return jsonify({"ok": True}), 202


@app.post("/api/sessions/<sid>/vtt")
def session_vtt(sid):
    d = safe_session_dir(sid)
    if not d.is_dir():
        abort(404)
    key = f"{sid}:vtt"
    if key in running:
        return jsonify({"ok": False, "reason": "already running"}), 409
    running.add(key)
    threading.Thread(target=run_vtt, args=(sid,), daemon=True).start()
    return jsonify({"ok": True}), 202


@app.post("/api/vtt/pull-all")
def vtt_pull_all():
    """The column-header action: clip the one whole chat log into every session
    that has a window to clip against. Each session still gets its own clip —
    this just saves clicking the column down one row at a time."""
    if not OUTPUT_DIR.is_dir():
        return jsonify({"ok": True, "started": []})
    started = []
    for p in sorted(OUTPUT_DIR.iterdir()):
        if not p.is_dir():
            continue
        key = f"{p.name}:vtt"
        if key in running:
            continue
        running.add(key)
        threading.Thread(target=run_vtt, args=(p.name,), daemon=True).start()
        started.append(p.name)
    return jsonify({"ok": True, "started": started}), 202


@app.post("/api/sessions/<sid>/clean")
def session_clean(sid):
    d = safe_session_dir(sid)
    if not d.is_dir():
        abort(404)
    key = f"{sid}:clean"
    if key in running:
        return jsonify({"ok": False, "reason": "already running"}), 409
    running.add(key)
    threading.Thread(target=run_clean, args=(sid,), daemon=True).start()
    return jsonify({"ok": True}), 202


@app.post("/api/sessions/<sid>/summarise")
def session_summarise(sid):
    d = safe_session_dir(sid)
    if not d.is_dir():
        abort(404)
    key = f"{sid}:analyse"
    if key in running:
        return jsonify({"ok": False, "reason": "already running"}), 409
    running.add(key)
    threading.Thread(target=run_analyse, args=(sid,), daemon=True).start()
    return jsonify({"ok": True}), 202


@app.post("/api/sessions/<sid>/meta")
def session_meta(sid):
    # Session start/end overrides. recorder-bot writes these for mic sessions and (after
    # the next deploy) for Discord sessions; this endpoint lets you trim them by hand
    # so a VTT/DDB chat pull hits the right window instead of catching whatever else
    # happened that hour.
    d = safe_session_dir(sid)
    if not d.is_dir():
        abort(404)
    body = request.get_json(silent=True) or {}
    meta = read_json(d / "meta.json") or {}
    # Only touch keys the caller actually sent. Treating "absent" as "clear it"
    # meant a captureMode-only POST silently wiped the session window.
    for k in ("startedAt", "endedAt"):
        if k not in body:
            continue
        v = body.get(k)
        if v is None:
            meta.pop(k, None)
        else:
            if not isinstance(v, str):
                abort(400, description=f"{k} must be ISO 8601 string")
            try:
                datetime.fromisoformat(v.replace("Z", "+00:00"))
            except ValueError:
                abort(400, description=f"{k} is not a valid ISO timestamp")
            meta[k] = v
    # "single" is inference, not a claim — let it be corrected to what it
    # actually was, since split vs app decides whether speaker attribution is
    # ground truth or guesswork.
    if "captureMode" in body:
        mode = body.get("captureMode")
        if mode is None:
            meta.pop("captureMode", None)
        elif mode in ("split", "app", "mic", "single", "none"):
            meta["captureMode"] = mode
        else:
            abort(400, description="captureMode must be split|app|mic|single|none")
    meta.setdefault("source", "discord")
    (d / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return jsonify(session_summary(d))


# ---- standalone mic recording --------------------------------------------

@app.post("/api/mic/start")
def mic_start():
    stamp = datetime.now().strftime("%Y-%m-%dT%H-%M-%S") + "-mic"
    d = OUTPUT_DIR / stamp
    d.mkdir(parents=True, exist_ok=True)
    open_mic_streams[stamp] = open(d / "raw.webm", "wb")
    (d / "meta.json").write_text(
        json.dumps({"source": "mic", "startedAt": datetime.now(timezone.utc).isoformat()}),
        encoding="utf-8",
    )
    return jsonify({"id": stamp})


@app.post("/api/mic/chunk/<sid>")
def mic_chunk(sid):
    f = open_mic_streams.get(sid)
    if not f:
        abort(404)
    f.write(request.get_data())
    return ("", 204)


@app.post("/api/mic/stop/<sid>")
def mic_stop(sid):
    f = open_mic_streams.pop(sid, None)
    if not f:
        abort(404)
    f.close()
    d = OUTPUT_DIR / sid
    raw = d / "raw.webm"
    out = d / "01-you-0.flac"
    r = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(raw), str(out)],
        capture_output=True, text=True,
    )
    if r.returncode != 0:
        return jsonify({"ok": False, "error": r.stderr[-2000:]}), 500
    raw.unlink()
    # Stamp endedAt on the existing meta.json so the row can show a real end and
    # the VTT/DDB chat window has both bounds. Mic sessions start clean because
    # mic_start() writes meta.json up front.
    meta_path = d / "meta.json"
    meta = read_json(meta_path) or {}
    meta["source"] = meta.get("source", "mic")
    meta["endedAt"] = datetime.now(timezone.utc).isoformat()
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return jsonify({"ok": True, "id": sid})


# ---- self-check + boot ----------------------------------------------------

def _self_check() -> None:
    import tempfile

    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        (d / "01-alice-111.flac").write_bytes(b"")
        (d / "transcript").mkdir()
        (d / "transcript" / "master.json").write_text('{"segments":[]}')
        s = session_summary(d)
        assert s["trackCount"] == 1, s
        assert s["hasTranscript"] and not s["hasSummary"], s
        assert s["transcribeState"] == "done", s
        assert s["analyseState"] == "idle", s

    # A status.json left saying "running" by a killed server must not read as
    # running forever — only this process's own job set counts as live.
    with tempfile.TemporaryDirectory() as tmp:
        d = Path(tmp)
        (d / "status.json").write_text('{"transcribe": {"state": "running"}}')
        s = session_summary(d)
        assert s["transcribeState"] == "idle", s

    try:
        safe_session_dir("../evil")
    except Exception:
        pass
    else:
        raise AssertionError("path traversal not blocked")
    try:
        safe_session_dir("a/b")
    except Exception:
        pass
    else:
        raise AssertionError("separator in id not blocked")

    print("OK")


if __name__ == "__main__":
    if "--self-check" in sys.argv:
        _self_check()
        sys.exit(0)
    print(f"Session dashboard -> http://localhost:{PORT}/")
    app.run(port=PORT, threaded=True)
