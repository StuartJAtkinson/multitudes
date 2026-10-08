# Roadmap — Multitudes

> **Auto Continue reads this file.** The `feature` phase takes the first unchecked
> `- [ ]` line below as its whole brief and ticks it by exact text, so milestones and
> phases are headings and every slice is one commit-sized, self-contained line.
> **Human-only** items carry no checkbox, so Auto never picks them up.

**Now:** no milestone queued — Phases 1–4 are shipped. Reviewed 2026-10-09: nothing
documented-but-unbuilt remains; the open ISSUES.md items are cosmetic drift.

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
- [x] Spotify (followed artists + liked tracks)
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
- [x] Wikidata-backed entity resolution — `entities.wikidata_qid + wikidata_props + resolved_at` (migration 004); `server/src/ai/wikidata.ts` MWAPI lookup (external-id per platform: P8972/P7329/P4033/P2399/P6552/P2013/P3805/P1902); `scripts/resolve-wikidata.ts` bulk pass; suggest pass must-merge on same QID, excludes pairs with conflicting non-null QIDs; QID surfaced as monospaced link in entity table. *(shipped 2026-08-15)*
- [x] Rich-identity scraper (Playwright, persistent Chromium) — `server/src/scraper/{browser,queue,login,crawler}.ts`, `routes/scraper.ts`, `db/005_scraper.sql`, `client/src/components/ScraperView.vue`. MVP: depth-3 crawl at 3s throttle, saves HTML+screenshot per page, login gate resolves via explicit signal OR 1s DB-poll safety net.
  - [x] DOM-tree extraction layer (parse saved HTML for follow/saved lists)
  - [x] Identity observations table (where "Spotify follow #42 = ambient" lands)
  - [x] Per-site depth override UI (schema supports 1-3, UI hard-codes default)
- [x] Importers: Pocket, Wallabag, OPML/RSS (blogs, podcasts, YouTube channels)
- [x] Visualise facet overlaps

*Phase 2 footnote:* the heuristic pre-merge runs as cosine-union-find when
`OPENAI_API_KEY` is set, otherwise falls back to the original token-overlap
union-find. Implementation lives in `server/src/ai/cluster.ts` (the
`preMerge` call at the top of `POST /api/facets/suggest`) and
`server/src/ai/embeddings.ts` (the OpenAI-compatible client used for
embedding). The LLM confirm/refine pass runs on top of either pre-merge
path.
