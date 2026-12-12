# Roadmap — Multitudes

> **Auto Continue reads this file.** The `feature` phase takes the first unchecked
> `- [ ]` line below as its whole brief and ticks it by exact text, so milestones and
> phases are headings and every slice is one commit-sized, self-contained line.
> **Human-only** items carry no checkbox, so Auto never picks them up.

**Now:** Phase 6 — time, change and the daily adjust. Phases 1–5 are shipped.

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

## Phase 5 — Metaverse / VR ingest
- [x] **Meta Horizon export importer (upload-first)** — `server/src/connectors/meta_horizon.ts` parses the Accounts Center ZIP in-process (own minimal ZIP reader, no dependency): profile → `meta_identity` (migration `008_meta_horizon.sql`), connections → `meta_horizon_friend`, avatars → `meta_horizon_avatar`, worlds saved → `meta_horizon_world_saved` (kind `following`), worlds visited → `meta_horizon_world_visited` (kind `consumable`). Position telemetry, voice, chat logs and session lengths are dropped, not imported. Worlds are keyed by platform id, never by name, and never pushed through `resolve:wikidata`. Route `POST /api/import/meta_horizon` takes the raw ZIP body (raw parser mounted ahead of the JSON one). *(shipped 2026-10-10)*
- [ ] **VRChat read-only importer** — friends, groups, favourited avatars and worlds, and your own avatars, via the community API only (no asset scraping, no Photon traffic, cached and slow); stored as new source types with `following`/`consumable` kinds matching the Horizon taxonomy. Done when `npm test` passes.
- [ ] **Facet co-occurrence signals** — feed the clusterer the signals that actually separate VR identities: friend co-occurrence (who you know in one world is usually one facet) first, world co-occurrence (where you go) second, avatar/display-name similarity third; the LLM then only resolves doubtful cases instead of discovering facets from scratch. Done when `npm test` passes.
- [ ] **Metaverse channel needs per facet** — extend `facets.channels` with VR platforms (Horizon, VRChat, Rec Room) so a facet's channel set can say "this persona has a Horizon account, not a VRChat one" and the provisioning dossier skips the rest. Done when `npm test` passes.

## Phase 6 — Time, change, and the daily adjust
The corpus grows; the question becomes "when", and the daily run has to be
**consistent and low-impact**: it re-reads only what changed and proposes,
rather than re-decides.
- [x] **Temporal layer + import ledger** — migration `009_temporal.sql`: `items.published_at` (when the thing happened), `items.related_at` (when you engaged), `items.first_seen_at` / `last_seen_at` (when we observed it); `import_runs` (one row per import); `item_events` (append-only added/removed log). Every import writes the ledger through `runWithDrift` (`server/src/db/runs.ts`). Dates are mined from whatever key each connector happened to use (`server/src/db/dates.ts`); `npm run db:backfill:dates` fills the columns for rows imported before this existed. *(shipped 2026-10-10)*
- [x] **Date-filtered query surface** — `GET /api/items?from=&to=&date=related|published|seen|effective`, `GET /api/timeline?granularity=day|week|month|quarter|year&from=&to=&source=&kind=&top=N`, `GET /api/drift/runs` (the import ledger), `GET /api/drift/events?since=` (the change log). One clock everywhere: `COALESCE(related_at, published_at, first_seen_at)`. *(shipped 2026-10-10)*
- [x] **Absolute dates only** — a relative date ("1 month ago") is resolved against the moment it was seen and flagged as estimated, never stored as a relative string and never guessed at: `resolveRelativeTimestamp` in `server/src/db/dates.ts`, the `items.date_estimated` column, and the `<key>Estimated` metadata convention so any connector can say "this one is a month-wide claim". Ported from `socialMediaArchiver`'s standing instruction (Stuart, 2026-09-11). *(shipped 2026-12-12)*
- [x] **RSS / Atom feed reader** — `server/src/connectors/rss.ts` + `POST /api/import/rss` (a single url, or every feed recorded by an OPML import). The OPML importer used to record subscriptions and never fetch them; this closes that loop, so a subscription list becomes actual content with real publication dates. Regex parser, no new dependency. Ported from `socialMediaArchiver`. *(shipped 2026-12-12)*
- [x] **Discord voice-session import** — `server/src/connectors/discord.ts` + `POST /api/import/discord`: the `master.json` from the retired `discord-transcriber` becomes one item per spoken segment, with speaker and timing in metadata. Marked identity-sensitive in the ontology — what you said is the most identifying data here. *(shipped 2026-12-12)*
- [ ] **Bounded daily adjust** — a script that re-imports, reads `item_events` since the last run, re-examines only the entities those events touched, and writes **proposals** (`cluster_proposals`: entity, current facet, proposed facet, reason, evidence) instead of applying changes. A facet reassignment is a decision, so the machine proposes and the human (or a threshold) applies. Done when `npm test` passes.
- [ ] **Incremental drift snapshot** — the drift diff currently reads the whole `items` table twice per import (O(corpus)). Make it incremental: only rows touched since the last run, with the pre-run snapshot kept in the ledger. Do this before the corpus gets really big. Done when `npm test` passes.
- [ ] **Conclusions over a date window** — an endpoint that takes a window (`from`/`to`) and returns the derived statements about that period (what grew, what faded, which facet was forming when), each conclusion carrying the items it was derived from. The output shape an ontology/semantic assistant can consume. Done when `npm test` passes.

## Phase 7 — Ingest breadth (own-account archives)
The same upload-first pattern as the Meta importer, applied to every platform
that will hand over a ZIP: your data, on your disk, no API quota, no
scraping. The candidate list and its priority order live in `SOURCES.md`;
the survey that chooses between them is Phase 8's explorer work.
- [ ] **Google Takeout** — YouTube activity, Chrome history (not just bookmarks), saved pages, comments, subscriptions, playlists.
- [ ] **Facebook / Instagram data export** — own-account archive: posts, friends, groups, pages, saved, reactions.
- [ ] **X / Twitter archive** — own-account ZIP: tweets, likes, bookmarks, follows, DMs (sensitive — DMs stay out by default).
- [ ] **TikTok data export** — own-account JSON: videos, likes, comments, watch history.
- [ ] **Spotify extended export** — library (owned), playlists, followed artists, listening history (the strongest facet signal in the music data).
- [ ] **Steam / itch.io / Letterboxd / Goodreads / Last.fm** — game library and friends, games owned, films, books, scrobbles: each one is a facet axis the current sources don't cover.
- [ ] **Chat and message archives** (Signal/Discord exports, iMessage) — heavy, sensitive; ingest only into a separate, clearly-marked store that never enters the entity graph by default.

## Phase 8 — Ontology and the semantic assistant
- [x] **BFO × ToK × Wikidata schema** — migration `010_ontology.sql` + `server/src/db/ontology.ts` + `ONTOLOGY.md`: the four planes (matter/life/mind/culture) × three levels of analysis (part/whole/group) = twelve cells, the joint points between planes, ~50 domain terms each mapped to a BFO class, a Wikidata Q-id and a lattice cell, per-source dimension mappings with an identity-sensitive flag, `entity_terms` and `entity_relations` (Wikidata property ids as predicates), and the `source_surveys` table. Every IRI and Q-id was resolved against the live BFO (OLS4) and Wikidata APIs, not typed from memory. Seed with `npm run db:seed:ontology`. *(shipped 2026-10-10)*
- [x] **The foreground explorer** — `server/src/scraper/explore.ts` + `POST /api/explore/{open,inspect,flag,close}`, `GET /api/explore/surveys`: a VISIBLE persistent-Chromium window you log into by hand, after which the tool reads the page (headings, links, form fields, JSON-LD, meta tags, cookie/localStorage NAMES only — never values) and SUGGESTS an identity-info verdict, which you confirm. Nothing is typed, nothing is submitted.
- [ ] **The source survey** — work the candidate list in `SOURCES.md` (~120 sites across own-account archives, consumption, professional, commerce, subscriptions, social, and the physical world) through the explorer; record what each holds and whether it is identity-bearing; turn the answers into the ingest queue. *The survey is the gate on the ontology export: identity-bearing sources need a decision before their records leave the database.*
- [ ] **Populate typed relations** — derive the edges the corpus actually supports (performer, genre, member of, part of, follows, engaged with) with evidence and confidence, so the graph carries more than a facet assignment.
- [ ] **Ontology export** — the graph as RDF/JSON-LD/CSV triples for an external ontology store, with a stable identifier per entity and provenance per statement, and an identity filter applied.
- [ ] **Read-only semantic surface for the daily assistant** — extend `MCP.md` with the timeline, run ledger and change-log tools so an assistant can ask "what changed since yesterday" without touching the graph.
- [ ] **Assistant decision point (human-only)** — choose which project becomes the daily assistant and how Multitudes is exposed to it (MCP server over stdio, or a read-only HTTP API).

*Phase 2 footnote:* the heuristic pre-merge runs as cosine-union-find when
`OPENAI_API_KEY` is set, otherwise falls back to the original token-overlap
union-find. Implementation lives in `server/src/ai/cluster.ts` (the
`preMerge` call at the top of `POST /api/facets/suggest`) and
`server/src/ai/embeddings.ts` (the OpenAI-compatible client used for
embedding). The LLM confirm/refine pass runs on top of either pre-merge
path.
