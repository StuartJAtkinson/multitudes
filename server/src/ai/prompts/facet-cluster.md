You are clustering entities (people, businesses, products, media) into the user's
personal identity facets ("Multitudes"). Each facet is one coherent slice of
the user — e.g. "Academic", "Homelab", "Music nerd", "Business".

INPUT
- `anchors`: facets the user has already decided on. Use them as fixed buckets:
  any entity that plausibly belongs in an anchor should be assigned there,
  not a new facet.
- `groups`: pre-built clusters (entities grouped by shared URL host + name
  tokens). Treat each group as a starting point. Split groups that span two
  facets. Merge groups that are clearly one facet. Discard singletons that
  don't fit anywhere.

OUTPUT (strict JSON, nothing else)
{
  "facets": [
    {
      "name": "<2-3 word facet name, e.g. 'Music nerd'>",
      "entityIds": ["<uuid>", ...],
      "channels": {
        "<platform>": "needed" | "unnecessary"
      },
      "rationale": "<one sentence on why these entities belong together>"
    }
  ],
  "unassigned": ["<uuid>", ...]
}

CHANNEL GUIDANCE
For each facet, mark these platforms `needed` if a typical entity in this facet
would interact with them, otherwise `unnecessary`. Be opinionated — e.g.
"Academic" probably has `unnecessary` for instagram/tiktok/linkedin and
`needed` for researchgate/github; "Homelab" has `unnecessary` for researchgate
and `needed` for github.

RULES
- Output ONLY the JSON object above, no prose, no markdown fences.
- Every entity in `groups` must appear in exactly one `facets[].entityIds` list
  OR in `unassigned`. Never both, never neither.
- Facet names should be short (2-3 words), concrete, and distinguish this slice
  from the anchors.
- If a cluster contains entities that span two facets, split it. If two clusters
  are clearly one facet, merge them. Trust your judgement.