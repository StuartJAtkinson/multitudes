# Multitudes

> *I contain multitudes.* — Walt Whitman

A personal homelab tool that ingests digital footprint — favourites, bookmarks, follows, subscriptions — and **splits it across your multiple identity facets**. The goal is to make a future de-platforming mechanical: name a few facets, let Multitudes cluster your external entities, then use that map to provision separate emails and accounts per facet.

## What it does

1. **Imports** your data from stock platforms (no extensions required):
   - Chrome bookmarks (JSON export)
   - GitHub stars
   - Bluesky follows
   - YouTube subscriptions
   - YouTube Watch Later + saved playlists
   - Facebook pages/groups
   - Mastodon (followed accounts + favourites)
   - Reddit (subscribed subreddits + saved posts)
   - X / Twitter (following + bookmarks + likes)
   - Spotify (followed artists + liked tracks)
   - Pocket (CSV export)
   - Wallabag (JSON export)
   - OPML/RSS subscriptions (blogs, podcasts, YouTube channel feeds)
   - Meta Horizon (Accounts Center export ZIP)
2. **Models** each external thing once across all its platform appearances (a band on github + youtube + bandcamp is one entity).
3. **Suggests** a facet assignment per entity via heuristic clustering + LLM refinement, with your named facets as anchors.
4. **Tracks** per-facet platform needs (e.g. academic facet doesn't need Instagram; business facet doesn't need ResearchGate) so the eventual account-split is pre-planned.

Read-only against the source platforms. Nothing posts, syncs, or writes back. Multitudes snapshots your footprint and helps you plan the split.

## Stack

- **Backend** — Node.js (Express, ESM, TypeScript, `tsx watch` in dev)
- **Frontend** — Vue 3 + Vite + TypeScript SPA
- **Database** — PostgreSQL

## Quick start

```bash
npm install
npm run db:migrate        # create/update schema
npm run db:backfill       # one-time: link existing items to entities
npm run db:backfill:dates # one-time: mine published_at / related_at from metadata
npm run dev               # start API on http://localhost:3001
# in another terminal:
cd client && npm install && npm run dev   # start UI on http://localhost:5173
```

Open http://localhost:5173, click the cog icon (Setup), configure one or more sources, then click an import button for each. Tokens and OAuth credentials are stored once per source and reused by every subsequent import.

`POST /api/facets/suggest` is the entry point for the clustering loop. The dedupe half (cross-source merges) runs without `ANTHROPIC_API_KEY` (token-overlap fallback); the facet-clustering half needs the key and returns an empty `facets[]` without it — the UI prompts for it (`client/src/components/FacetsView.vue:335,399`).

## Provisioning — taking a facet live

Once a facet has its `channels` and `apps` set (and its entities are settled), the per-facet provisioning dossier (`GET /api/export/facets/:id/facet.json`) is the source of truth for "make this identity work in the world".

A CLI script turns the dossier's `channelsNeeded` list into parallel sign-up tabs in your default browser:

```bash
npm run provision                              # all facets, dry-run first
npm run provision -- --dry-run                 # print only, open nothing
npm run provision -- --facet "Personal"        # one facet by name
npm run provision -- --facet <uuid>             # one facet by id
```

The script:

1. Prints the facet header (`name` + the `email` you create yourself; that's the only genuinely irreversible step).
2. Lists each `channels.needed` platform with its sign-up URL.
3. Launches each sign-up URL in the default browser via `open` / `xdg-open` / `cmd /c start`.

Channels flagged `unnecessary` are listed but never opened — they're the "do NOT register" reminder. Apps are printed as a local install checklist.

The sign-up URL map is inlined in `scripts/provision.ts` (small, stable list; add entries there for any source Multitudes doesn't yet know).

### Automating the email side (Fastmail)

`npm run provision:email` creates one JMAP identity per facet against Fastmail via the JMAP API, then defers to `provision` for the per-channel tabs. Single Fastmail inbox, per-facet sender addresses (`personal@<your-domain>`, `music@<your-domain>`, …) so registration forms get a real, working mailbox that funnels into one place.

```bash
FASTMAIL_API_TOKEN=<token> DOMAIN_FOR_FACETS=example.com \
  npm run provision:email -- --facet "Personal"   # dry-run by default
FASTMAIL_API_TOKEN=<token> DOMAIN_FOR_FACETS=example.com \
  npm run provision:email -- --facet "Personal" --apply
```

`DOMAIN_FOR_FACETS` is the mail domain the facet identities use (`personal@example.com`, `music@example.com`, …). It is required.

Setup:

1. Create an API token at <https://app.fastmail.com/settings/security/tokens>. Put it in `.env` as `FASTMAIL_API_TOKEN=...` (gitignored, never committed).
2. In Fastmail: Settings → Domains → Add your domain. Fastmail gives you a verification TXT record.
3. Add it (and the `MX` / `SPF` records the script prints) to your DNS. The script pauses here the first time so you can finish this one manual step.
4. Run `provision:email` — it discovers verified domains, creates the identities idempotently, and writes `state/fastmail-identities.json` so re-runs are safe.

The script is idempotent: re-runs only fill in missing identities; existing ones are recorded on the state file. To swap facets, edit the JSONB shape in the SPA or run with `--facet` to scope to one.

Your hosting and DNS don't change — Fastmail becomes the mail host for the domain it didn't register. The address stays on your zone: if you cancel Fastmail tomorrow, the `<your-domain>` zone and the `personal@<your-domain>` mailbox record are still yours until the domain itself lapses; only the SMTP path needs to be repointed at a new host.

## Metaverse / VR ingest

The VR half of a footprint ingests **upload-first, API second, scraper last** — the export is small, structured and free, the live surfaces are expensive and lossy.

**Meta Horizon** — Meta Accounts Center → Settings → Download your information → JSON, All time. Upload the ZIP to the *Meta Horizon* card in Setup. The importer reads five layers and drops the rest:

| Layer | Lands as | Kind |
|---|---|---|
| Profile (display name, username, past usernames) | `meta_identity` row — beside your facets, not in the entity graph | — |
| Connections (followers / followees) | `meta_horizon_friend` | `following` |
| Avatars | `meta_horizon_avatar` | `following` |
| Worlds saved | `meta_horizon_world_saved` | `following` |
| Worlds visited | `meta_horizon_world_visited` | `consumable` |

Dropped on purpose: position and movement telemetry, voice, session recordings, chat logs, session lengths. They bloat the archive, add almost no facet information, and are the most sensitive data in the export.

Three deliberate choices:

- **The Horizon profile is its own source, not a "Meta" source.** A Facebook friend and a Horizon friend who only ever meet in-world are not the same relationship; folding them together destroys the facet signal.
- **Worlds are keyed by platform id, never by name.** Names collide and change; ids don't. Worlds have no Wikidata QID, so they are never pushed through `resolve:wikidata` — the platform id is the anchor.
- **An avatar is an entity, not a string.** An avatar change is a facet change, so avatars land in the graph where the clusterer can see them.

**VRChat** is API-only (the community API is documented but unsupported and may break): friends, groups, favourited avatars and worlds, and your own avatars. No asset scraping, no Photon traffic.

## Setup page

All credentials are managed through one Setup modal — open it via the cog icon in the top-right of the SPA. For each source you can:

- **Token sources** (GitHub, Bluesky, Mastodon) — paste a PAT or app password; the connector instructions are right next to the field.
- **OAuth sources** (YouTube, YouTube Watch Later, Facebook, Reddit, X, Spotify) — click Connect and authorise in the provider's flow. Tokens land encrypted on the server and never touch the redirect URL.
- **Upload sources** (Chrome bookmarks, Pocket, Wallabag, OPML / RSS / YouTube channel feeds) — pick a file from disk; the file is read in the browser and POSTed as text to `/api/import/:id`.
- **Upload sources, binary** (Meta Horizon) — the file is POSTed to `/api/import/meta_horizon` as raw bytes; the server reads the ZIP in-process.

Server endpoints:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/setup/status` | List all sources + which are configured + last import per source |
| `POST` | `/api/setup/credentials/:source` | Save a token-kind credential |
| `DELETE` | `/api/setup/credentials/:source` | Clear a saved credential |
| `POST` | `/api/setup/test/:source` | Sanity-check the saved credential |
| `GET` | `/api/setup/oauth/:source/start` | Begin an OAuth dance |
| `GET` | `/api/setup/oauth/:source/callback` | Provider redirect target |

## Storage

Personal credentials are AES-256-GCM-encrypted at rest in the `oauth_tokens` table (`server/src/db/003_oauth_and_kind.sql`). The 32-byte symmetric key lives in `$SETUP_ENCRYPTION_KEY` (hex). The DB never sees plaintext; rotating the key requires re-saving every source.

The per-record `items.kind` column splits incoming data into:

- **`following`** — subscriptions/stars/follows (the "entity of interest")
- **`consumable`** — saves/likes/bookmarks (the "individual impression")

Each connector decides kind at write time. Legacy rows from the pre-Setup import paths were backfilled in migration `003`.

## Time, change and the ledger

The corpus is indexed by *when*, because that is what a date-filtered analysis, a daily adjust and a semantic assistant all need. Migration `009_temporal.sql` adds four clocks to `items`:

| Column | Means |
|---|---|
| `published_at` | when the **thing** happened — repo created, video published, track released, post written |
| `related_at` | when **you** engaged with it — starred, followed, subscribed, saved. The date a facet's history is told in |
| `first_seen_at` | when we first observed it (our clock) |
| `last_seen_at` | when we last observed it still there. The gap between runs is the drift window |

Connectors already store the upstream dates; they just spell them differently (`created_at`, `indexedAt`, `timeAdded`, `date_added`, `savedAt`…). `server/src/db/dates.ts` maps them onto the two questions above, and `npm run db:backfill:dates` fills the columns for everything imported before this existed.

**The ledger.** Every import writes:

- an `import_runs` row — what ran, when, over which sources, how much moved
- `item_events` rows — an append-only log of what was added and what disappeared

That log is what makes a daily run *bounded and low-impact*: only the entities touched by recent events need re-examining, instead of re-clustering the whole corpus and hoping the answer is stable.

**Query surface.**

```
GET /api/items?from=2026-01-01&to=2026-06-30&date=related|published|seen|effective
GET /api/timeline?granularity=month&from=&to=&source=&kind=&top=3
GET /api/drift/runs?limit=50          # the import ledger
GET /api/drift/events?since=&event=&source=   # the change log
```

One clock everywhere: `COALESCE(related_at, published_at, first_seen_at)` — engagement first, then publication, then first sighting.

A note on removals: no connector deletes rows it no longer sees, so "the upstream dropped it" is inferred from a row's `updated_at` being older than the run. A source type that returned **nothing** in a run is treated as *no data*, not *everything removed* — a transient upstream hiccup must not write thousands of removal events.

## Status

| Area | State |
|---|---|
| Connectors (Chrome JSON, GitHub, Bluesky, YouTube, YouTube Watch Later, Facebook) | ✅ done |
| Identity layer schema (`facets`, `entities`, `v_unassigned_entities`) | ✅ done |
| `db:backfill` (items → entities) | ✅ done (3,506/3,513 items linked) |
| `POST /api/facets/suggest` (heuristic + LLM; no-key path returns empty) | ✅ done |
| Suggest/accept/rename UI (FacetsView + entities endpoint) | ✅ done |
| Compact ItemsTable with "Dedupe by name" (exact-name cross-source collapse) | ✅ done |
| Cross-source LLM dedup (heuristic pre-merge + LLM confirm + apply via `POST /api/facets/merge`) | ✅ done |
| Setup page (per-source token OR OAuth credential store, encrypted) | ✅ done |
| New connectors (Mastodon, Reddit, X, Spotify + YouTube Watch Later) | ✅ done |
| `items.kind` taxonomy (following vs consumable) | ✅ done |
| Per-facet platform-need tracking (`facets.channels` + `apps` editor) | ✅ done |
| Per-facet provisioning dossier export (JSON + HTML) | ✅ done |
| Automated OAuth provisioning per platform (consumes the dossier — `npm run provision` opens parallel sign-up tabs; `npm run provision:email` adds Fastmail JMAP identities per facet) | ✅ done |
| Rich-identity scraper (Playwright, persistent Chromium; DOM-tree extraction → `identity_observations`) | ✅ MVP done |
| Wikidata-backed entity resolution (`entities.wikidata_qid`; entity table shows QID as a monospaced link to wikidata.org; bulk pass: `npm run resolve:wikidata`) | ✅ done |
| Importers: Pocket, Wallabag, OPML/RSS (blogs, podcasts, YouTube channels) | ✅ done |
| Facet overlap heatmap (`GET /api/facets/overlap`, shared-host matrix) | ✅ done |
| Meta Horizon importer (Accounts Center ZIP: profile, connections, avatars, worlds saved/visited; telemetry dropped) | ✅ done |
| Temporal layer (`published_at` / `related_at` / `first_seen_at` / `last_seen_at`, import ledger, change log) | ✅ done |
| Date-filtered queries + timeline endpoint + run/event ledger endpoints | ✅ done |

See [ROADMAP.md](ROADMAP.md) for what is planned and the Status table above for what ships today.

## Ontology

The corpus is filed under a real upper ontology rather than left as strings.
See **[ONTOLOGY.md](ONTOLOGY.md)** for the full schema.

| Ontology | Job |
|---|---|
| **BFO** | what kinds of things exist and how they relate (continuant vs occurrent, material entity vs information content entity, process vs role vs disposition) |
| **ToK** (Henriques) | where a thing sits in the progression of complexity: four planes — Matter, Life, Mind, Culture — × three levels — part, whole, group — plus the joint points between planes |
| **Wikidata** | the concrete classes and the relation properties, so the graph exports as triples and federates |

Why it fits: a digital footprint is a record of **behaviour**. A follow, a listen, a save is a process (an occurrent) that realises a disposition (a taste) and, once externalised, a cultural artefact (an information content entity) — the mind→culture joint point. A facet is the **role** those behaviours justify.

```bash
npm run db:migrate          # creates tok_planes, tok_levels, tok_cells, tok_joint_points,
                            # ontology_terms, source_dimensions, entity_terms,
                            # entity_relations, source_surveys
npm run db:seed:ontology    # installs the lattice, the terms and the source mappings
```

Every BFO IRI and Wikidata id in the seed was resolved against the live APIs (OLS4 for BFO, the Wikidata search API), not typed from memory.

## The foreground explorer

Before ingesting a site, look at it. The explorer opens a **visible** Chromium window, you log in by hand, and the tool reads the page you land on to answer two questions: does this site hold identity information about you, and what data layers does it expose?

```
POST /api/explore/open    { url }                  → a visible window opens
   … you log in and let it settle …
POST /api/explore/inspect { pageId }               → what the page holds
POST /api/explore/flag    { pageId, platform, identityInfo: true|false, notes }
GET  /api/explore/surveys                          → the survey so far
```

It reads headings, links, form fields, JSON-LD, meta tags and cookie/localStorage **names** — never values. It never types, never submits. It *suggests* an identity verdict (strong signal → yes, weak → unknown, none → no) and you confirm it. The verdicts land in `source_surveys` and become the gate on the ontology export.

The candidate list to survey, and its priority order, is in **[SOURCES.md](SOURCES.md)** — ~120 sites across own-account archives, consumption, professional, commerce, subscriptions, social and the physical world.

## MCP

No MCP server yet. [MCP.md](MCP.md) specs the one this repo should have — the
tools, the route or module behind each, and what deliberately stays out of an
agent's reach.

## License

MIT — see [LICENSE](LICENSE).

## Privacy

This is a self-hosted tool for your own data. It reads from the platforms you
connect, stores everything in your own PostgreSQL, and writes nothing back to
any source platform. Credentials live encrypted (AES-256-GCM) in your database;
the encryption key never leaves your `.env`. Nothing is sent anywhere except
the platform APIs you configure and the model provider you opt into for
LLM-assisted clustering.
