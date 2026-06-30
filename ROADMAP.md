# Roadmap — Multitudes

Ingests your digital footprint (bookmarks, stars, follows, subscriptions) and
splits it across your identity facets, so a future de-platforming/account-split
is mechanical.

## Phase 1 — Import ✅
- [x] Chrome bookmarks (JSON/HTML)
- [x] GitHub stars
- [x] Bluesky follows
- [x] YouTube subscriptions
- [x] Facebook pages/groups

## Phase 2 — Model & cluster
- [x] Model each external entity once across all platform appearances
- [ ] Heuristic clustering + LLM facet refinement against named anchors
- [ ] Per-facet platform-need tracking

## Phase 3 — Act
- [ ] Export per-facet entity maps
- [ ] Provision separate emails/accounts per facet from the map
- [ ] Re-import to detect drift

## Later
- [ ] More importers (Mastodon, Reddit, Spotify)
- [ ] Visualise facet overlaps
