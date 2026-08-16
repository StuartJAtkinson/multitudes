# Roadmap — Multitudes

Ingests your digital footprint (bookmarks, stars, follows, subscriptions) and
splits it across your identity facets, so a future de-platforming/account-split
is mechanical.

## Phase 1 — Import ✅
- [x] Chrome bookmarks (JSON/HTML)
- [x] GitHub stars
- [x] Bluesky follows
- [x] YouTube subscriptions
- [x] YouTube Watch Later + saved playlists
- [x] Facebook pages/groups
- [x] Mastodon (followed + favourites)
- [x] Reddit (subscribed + saved)
- [x] X / Twitter (following + bookmarks + likes)
- [x] Spotify (followed artists + liked tracks + saved podcasts)
- [x] Setup page — single combined credential store (token OR OAuth per source, AES-GCM at rest)

## Phase 2 — Model & cluster
- [x] Model each external entity once across all platform appearances
- [x] Per-record kind taxonomy (`following` vs `consumable`)
- [x] Heuristic clustering + LLM facet refinement against named anchors
- [x] Per-facet platform-need tracking (`facets.channels` toggle pills + `facets.apps` textbox; `client/src/components/FacetsView.vue` × `useFacets.ts`)

## Phase 3 — Act
- [x] Export per-facet entity maps — JSON + HTML provisioning dossier; channels/apps checklist + per-entity items (`server/src/routes/export.ts` facet routes + `client/src/components/FacetsView.vue` export buttons)
- [x] Provision separate emails/accounts per facet from the map — `npm run provision` launches parallel browser tabs to each channel's sign-up page
- [x] Email-side automation — `npm run provision:email` creates one Fastmail JMAP identity per facet (`<local-part>@<your-domain>`), single inbox many addresses; DNS verification gated by one manual pause (`scripts/provision-email.ts`)
- [x] Re-import to detect drift

## Phase 4 — Extend
- [ ] Importers: Pocket, Wallabag, OPML/RSS (blogs, podcasts, YouTube channels)
- [ ] Visualise facet overlaps
- [ ] Wikidata-backed entity resolution (next build target)

*Phase 2 footnote:* embedding-based clustering (the cosine-upgrade from
token-overlap union-find) shipped on 2026-07-27 via FEATURE-MATRIX §B —
`server/src/ai/cluster.ts` now embeds entities and union-finds over a
tunable cosine threshold, with the LLM confirm/refine pass kept. Tick it
off the Phase 2 list when this footnote is refreshed.
