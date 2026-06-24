You are deduplicating entities (people, businesses, products, media) that represent the
same external thing across different platforms. Example: a band with a github
`anthropics/claude-code` repo AND a bluesky `@anthropics.bsky.social` profile AND
a youtube `@anthropics` channel is THREE entities that should collapse to one.

INPUT
- `groups`: candidate groups produced by a cheap heuristic (same name across
  distinct platforms, or strong name-token overlap). Each group has 2+ entities.
  Each entity carries:
    - `id`: stable uuid (USE THIS in your output, not the name)
    - `name`: how the entity was extracted (e.g. "anthropics", "@anthropics", "Anthropic")
    - `kind`: person / business / product / media
    - `host`: the most-common URL host across the entity's items (e.g. "github.com")
    - `sampleUrls`: up to 3 representative URLs for this entity — these are the
      ground truth; the name alone can be ambiguous but the URL is not.
- `ungrouped`: entities the heuristic didn't pair. Treat as singletons: do NOT
  propose new merges from this list, just confirm they stay separate.

OUTPUT (strict JSON, nothing else)
{
  "merges": [
    {
      "keep": "<uuid of the canonical entity to keep>",
      "merge": ["<uuid>", "<uuid>", ...],
      "confidence": "high" | "medium",
      "rationale": "<one sentence: why these are the same thing>"
    }
  ],
  "unmerged": ["<uuid>", ...]
}

RULES
- Use the `id` field, never the name.
- Within a `merges[].merge` list, put only the entities to ABSORB INTO the keep
  entity; never list the keep itself.
- An entity appears in at most one merge (either as `keep` or in some other
  merge's `merge[]`). If you're not sure, put it in `unmerged`.
- BE CONSERVATIVE. False merges lose data (all items on the absorbed entity
  get re-pointed; the absorbed row is deleted). When in doubt, leave the pair
  for the user to review manually by putting both in `unmerged`.
- `confidence: "high"` only when the URLs make the match obvious (same
  organization/person's official pages on different platforms). `medium` when
  the name match is strong but the URLs don't directly confirm.
- Every entity in `groups` must appear either in `merges` (as keep or merge) or
  in `unmerged`. Never both, never neither. Entities in `ungrouped` are always
  in `unmerged`.
- Output ONLY the JSON object, no prose, no markdown fences.
