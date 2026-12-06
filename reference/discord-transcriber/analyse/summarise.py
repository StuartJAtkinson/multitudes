#!/usr/bin/env python3
"""LLM session summarisation — V1: one-shot, entity-informed, multi-provider.

Reads master.json + entities.json (from ner.py), calls the LLM via
`providers.call_chain` (priority list with failover), writes summary.json.

Provider config (priority list, first-with-key wins on each call):
  - Set PROVIDERS="anthropic,openrouter,groq" (comma-separated preset ids) to
    override the order. Known ids (see providers.py DEFAULT_BASE): anthropic,
    openai, openrouter, groq, deepseek, google, minimax, ollama, litellm,
    huggingface.
  - Each provider reads its API key from its preset env var
    (ANTHROPIC_API_KEY / OPENAI_API_KEY / OPENROUTER_API_KEY / GROQ_API_KEY
    / DEEPSEEK_API_KEY / GEMINI_API_KEY / MINIMAX_API_KEY / HF_API_KEY
    / LITELLM_MASTER_KEY; ollama needs none).
  - Override a slot's model with PROVIDER_<N>_MODEL or PROVIDER_<ID>_MODEL.
  - The recorder bot does not launch this script. Auto-transcribe was removed
    from /stop on 2026-08-12 in favour of the dashboard's Summarise button, which
    spawns the pipeline and sets PROVIDERS itself (webapp/server.py). The bot's
    /llm-order command was deleted on 2026-08-24 for the same reason.
    DEFAULT_PROVIDERS below is the fallback when PROVIDERS is unset.

Output schema:
    {
      "session": "...",
      "generated_at": "...",
      "duration_min": 0.6,
      "speaker_count": 2,
      "events": [
        {"time": "00:01:23", "type": "combat|discovery|social|npc_action|player_action|travel", "description": "..."}
      ],
      "npc_interactions": [
        {"speaker": "stuartjatkinson", "npc": "Hannay", "action": "described", "detail": "..."}
      ],
      "plot_hooks": [
        {"hook": "...", "status": "open|resolved|introduced", "related_npcs": ["..."]}
      ],
      "summary": "2-3 paragraph narrative summary...",
      "location_descriptions": [
        {"name": "...", "described_by": "DM", "detail": "...", "timestamp": "00:02:11"}
      ]
    }

Usage:
    python summarise.py <session_dir>
    python summarise.py <dir>/transcript/master.json
    python summarise.py --entities <path> --transcript <path> --output <path>
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from providers import Provider, call_chain, preset


# Fallback when PROVIDERS is unset. The dashboard sets it explicitly.
# (overridable via env PROVIDERS="anthropic,openrouter,groq").
DEFAULT_PROVIDERS = ["anthropic", "openrouter", "groq", "google"]


def load_provider_chain() -> list[Provider]:
    """Build the runtime provider priority list.

    Order source: PROVIDERS env (comma-separated ids) → DEFAULT_PROVIDERS.
    Each provider is built from its preset; the preset pulls the API key from
    the process env.
    """
    ids = [s.strip() for s in os.environ.get("PROVIDERS", "").split(",") if s.strip()]
    if not ids:
        ids = DEFAULT_PROVIDERS
    out = []
    for i, pid in enumerate(ids):
        # Per-slot model override via PROVIDER_<N>_MODEL or PROVIDER_<ID>_MODEL
        model = (os.environ.get(f"PROVIDER_{i}_MODEL")
                 or os.environ.get(f"PROVIDER_{pid.upper()}_MODEL", ""))
        try:
            out.append(preset(pid, model=model))
        except KeyError:
            print(f"[summarise] WARN: unknown provider id in PROVIDERS: {pid}", file=sys.stderr)
    return out


def load_json(path: Path) -> dict:
    with path.open(encoding="utf-8") as f:
        return json.load(f)


def resolve_inputs(target: Path) -> tuple[Path, Path, str]:
    """Returns (master_json, entities_json, session_name)."""
    if target.is_dir():
        session = target.name
        master = target / "transcript" / "master.json"
        entities = target / "summary" / "entities.json"
    elif target.name == "master.json":
        session = target.parent.name
        master = target
        entities = target.parent.parent / "summary" / "entities.json"
    else:
        session = target.stem
        master = target
        entities = None
    return master, entities, session


def build_prompt(session: str, master: dict, entities: dict | None) -> str:
    segments = master.get("segments", [])
    duration = master.get("duration_sec", 0) or 0
    speakers = master.get("speakers", [])

    # Format transcript for LLM
    def fmt_ts(s):
        h, rem = divmod(int(s), 3600)
        m, sec = divmod(rem, 60)
        return f"{h:02d}:{m:02d}:{sec:02d}"

    lines = []
    for seg in segments:
        lines.append(f"[{fmt_ts(seg['start'])}] {seg['speaker']}: {seg['text']}")

    transcript_text = "\n".join(lines)

    entity_context = ""
    if entities and entities.get("entities"):
        names = [e["name"] for e in entities["entities"]]
        entity_context = (
            f"\n\nKNOWN ENTITIES (from NER — use these for consistent naming):\n"
            + "\n".join(f"  - {n}" for n in names)
        )

    return (
        f"You are a D&D campaign analyst. Analyse the following transcript from "
        f"session '{session}' ({len(speakers)} players, ~{duration/60:.0f} min). "
        f"Produce a structured summary in JSON.\n"
        f"{entity_context}\n"
        f"RULES:\n"
        f"  - Extract ALL events: combat, discovery, social, travel, NPC actions.\n"
        f"  - NPC_INTERACTIONS: who initiated, who was the target/NPC, what happened.\n"
        f"  - PLOT_HOOKS: mysteries, open questions, things left unresolved.\n"
        f"  - SUMMARY: 2-3 paragraph in-world recap (write as a narrator, past tense).\n"
        f"  - LOCATION_DESCRIPTIONS: places described by the DM; fill gaps if sparse.\n"
        f"  - Use the entity names from KNOWN ENTITIES for consistency.\n"
        f"  - Return ONLY valid JSON matching this schema:\n"
        + JSON_SCHEMA
        + "\n\nTRANSCRIPT:\n"
        + transcript_text
    )


JSON_SCHEMA = """
{
  "events": [
    {"time": "HH:MM:SS", "type": "combat|discovery|social|npc_action|player_action|travel", "description": "..."}
  ],
  "npc_interactions": [
    {"speaker": "...", "npc": "...", "action": "described|quest_given|negotiated|attacked|questioned", "detail": "..."}
  ],
  "plot_hooks": [
    {"hook": "...", "status": "open|resolved|introduced", "related_npcs": ["..."]}
  ],
  "summary": "...",
  "location_descriptions": [
    {"name": "...", "described_by": "DM", "detail": "...", "timestamp": "HH:MM:SS"}
  ]
}
"""


def call_llm(prompt: str, system: str = "") -> tuple[dict, list[str]]:
    """Run the prompt through the configured provider chain (failover built-in).

    Returns (parsed_json, list_of_provider_ids_tried).
    """
    providers = load_provider_chain()
    if not providers:
        raise SystemExit(
            "No LLM providers configured. Set PROVIDERS=anthropic,openrouter "
            "in the environment (or .env) and provide at least one API key "
            "(ANTHROPIC_API_KEY / OPENROUTER_API_KEY / GROQ_API_KEY / GEMINI_API_KEY)."
        )

    tried = [p.id for p in providers]
    print(f"[summarise] Trying {len(providers)} provider(s): "
          + ", ".join(f"{p.id}({'key' if p.key or p.api_type=='ollama' else 'NO KEY'})" for p in providers))

    text = call_chain(
        providers,
        messages=[{"role": "user", "content": prompt}],
        system=system,
        max_tokens=16384,  # reasoning models (MiniMax-M2) spend a chunk of the
                            # budget on <think> before the actual JSON answer
    ).strip()

    # Strip markdown code fences if present
    if text.startswith("```"):
        lines = text.splitlines()
        text = "\n".join(lines[1:-1] if lines and lines[-1].strip() == "```" else lines[1:])

    # Smaller / less-instructable local models (e.g. Ollama llama3.1) often
    # prepend prose ("Here is the JSON:") despite the system prompt telling
    # them not to — take the outermost {...} span rather than failing outright.
    start, end = text.find("{"), text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start:end + 1]

    return json.loads(text), tried


def write_output(summary: dict, output: Path, session: str, providers_used: list[str]) -> None:
    out = {
        "session": session,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "providers_tried": providers_used,
        "provider_used": providers_used[0] if providers_used else None,
        "duration_min": round((summary.get("duration_sec") or 0) / 60, 1),
        "speaker_count": len(summary.get("speakers", [])),
        **summary,
    }
    # Remove top-level keys that come from master.json (avoid dup)
    for k in ("session", "duration_sec", "speakers", "segment_count", "segments"):
        out.pop(k, None)

    output.write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[summarise] Wrote -> {output}")


def main() -> None:
    ap = argparse.ArgumentParser(description="LLM session summarisation from master.json + entities.")
    ap.add_argument("target", type=Path, help="Session dir, transcript dir, or master.json path.")
    ap.add_argument("--entities", type=Path, default=None,
                    help="Explicit entities.json path (overrides auto-detection).")
    ap.add_argument("--transcript", type=Path, default=None,
                    help="Explicit master.json path.")
    ap.add_argument("--output", type=Path, default=None,
                    help="Output summary.json path.")
    args = ap.parse_args()

    master_path = args.transcript or args.target
    if master_path.is_dir():
        master_path = master_path / "transcript" / "master.json"
    elif master_path.name != "master.json":
        master_path = master_path.parent / "master.json"

    entities_path = args.entities
    if not entities_path:
        entities_path = master_path.parent.parent / "summary" / "entities.json"

    if not master_path.exists():
        raise SystemExit(f"master.json not found: {master_path}")

    session = master_path.parent.name
    master = load_json(master_path)
    entities = load_json(entities_path) if entities_path and entities_path.exists() else None

    prompt = build_prompt(session, master, entities)
    summary, tried = call_llm(prompt, system="You are a D&D campaign analyst. Return only valid JSON.")

    if args.output:
        output = args.output
    else:
        summary_dir = master_path.parent.parent / "summary"
        summary_dir.mkdir(exist_ok=True)
        output = summary_dir / "summary.json"

    write_output(summary, output, session, tried)


if __name__ == "__main__":
    main()
