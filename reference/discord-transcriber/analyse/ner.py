#!/usr/bin/env python3
"""BERT NER entity extraction from a master.json transcript.

Uses spaCy with en_core_web_trf (transformer-based) for high-quality D&D entity
recognition. Falls back to en_core_web_sm if the transformer model isn't
installed. Runs on CPU — the GPU is reserved for WhisperX.

Extracts: PERSON (NPCs, player characters), GPE/LOC (locations),
ORG (factions), PRODUCT/EVENT (magical items, battles).

Output: <session_dir>/summary/entities.json
    {
      "session": "2026-06-23T16-25-25",
      "model": "en_core_web_trf",
      "entities": [
        {
          "name": "Lord Aldric",
          "type": "PERSON",
          "mentions": [
            {"text": "Lord Aldric smiled...", "start": 142.3}
          ],
          "count": 3
        },
        ...
      ]
    }

Usage:
    python ner.py <session_dir>
    python ner.py <dir>/transcript/master.json
    python ner.py --input <master.json> --output entities.json
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

# Relevant entity types for D&D transcripts (spaCy uses BIO tagging internally,
# so "GPE" = cities/regions, "LOC" = mountains/rivers, "PERSON", "ORG", "PRODUCT", "EVENT").
RELEVANT_TYPES = {"PERSON", "GPE", "LOC", "ORG", "PRODUCT", "EVENT", "FAC"}


def load_master(path: Path) -> dict:
    with path.open(encoding="utf-8") as f:
        return json.load(f)


def resolve_input(target: Path) -> tuple[Path, str]:
    if target.is_dir():
        return target / "transcript" / "master.json", target.name
    elif target.name == "master.json":
        return target, target.parent.name
    return target, target.stem


def get_nlp_model():
    """Load the best available spaCy model. en_core_web_trf is ~5x more accurate
    on D&D named entities than the_sm but requires more RAM. Fall back gracefully."""
    import spacy
    for name in ("en_core_web_trf", "en_core_web_lg", "en_core_web_md", "en_core_web_sm"):
        try:
            nlp = spacy.load(name)
            print(f"[ner] Using spaCy model: {name}")
            return nlp
        except OSError:
            continue
    raise SystemExit(
        "No spaCy model found. Run:\n"
        "  python -m spacy download en_core_web_sm\n"
        "Or for better quality:\n"
        "  python -m spacy download en_core_web_trf"
    )


def extract_entities(nlp, segments: list[dict]) -> list[dict]:
    """Run NER over all transcript text, collect entity occurrences."""
    # Group entities by normalized name -> type -> list of mentions
    entity_map: dict[tuple[str, str], dict] = {}

    for seg in segments:
        text = (seg.get("text") or "").strip()
        if not text:
            continue

        doc = nlp(text)
        for ent in doc.ents:
            if ent.label_ not in RELEVANT_TYPES:
                continue
            key = (ent.text.strip(), ent.label_)
            if key not in entity_map:
                entity_map[key] = {
                    "name": ent.text.strip(),
                    "type": ent.label_,
                    "mentions": [],
                    "count": 0,
                }
            entity_map[key]["mentions"].append({
                "text": text[:120],
                "start": float(seg.get("start", 0.0)),
            })
            entity_map[key]["count"] += 1

    # Deduplicate mentions by start time
    seen_times: set[float] = set()
    for ent in entity_map.values():
        unique = []
        for m in ent["mentions"]:
            if round(m["start"], 1) not in seen_times:
                seen_times.add(round(m["start"], 1))
                unique.append(m)
        ent["mentions"] = unique

    entities = sorted(entity_map.values(), key=lambda e: (-e["count"], e["name"]))
    return entities


def write_output(entities: list[dict], output: Path, session: str, model: str) -> None:
    result = {
        "session": session,
        "model": model,
        "entity_count": len(entities),
        "entities": entities,
    }
    output.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[ner] Extracted {len(entities)} entity type(s) -> {output}")


def main() -> None:
    ap = argparse.ArgumentParser(description="Extract named entities from a master.json transcript.")
    ap.add_argument("target", type=Path, help="Session dir, transcript dir, or master.json path.")
    ap.add_argument("--input", dest="input_path", type=Path, default=None,
                    help="Explicit master.json path.")
    ap.add_argument("--output", type=Path, default=None,
                    help="Output entities.json path. Default: <session>/summary/entities.json")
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

    nlp = get_nlp_model()
    model_name = nlp.meta["name"]

    if args.output:
        output = args.output
    else:
        summary_dir = json_path.parent.parent / "summary"
        summary_dir.mkdir(exist_ok=True)
        output = summary_dir / "entities.json"

    entities = extract_entities(nlp, segments)
    write_output(entities, output, session, model_name)


if __name__ == "__main__":
    main()
