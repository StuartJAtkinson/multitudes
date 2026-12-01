# MCP — multitudes

**Design spec.** No MCP server exists yet. This is the surface this repo should
expose, mapped to the Express routers that already implement it.

- **Proposed server:** `multitudes`
- **Transport:** stdio
- **Backs onto:** `server/src/routes/{items,entities,facets,categories,drift,scraper,export}.ts`

## Why this repo wants one

multitudes is a personal identity graph — items you follow/like/save across
platforms, resolved into entities, faceted, deduped. It is a **corpus with a
query surface**, which is the single best fit for MCP: an agent asking "which
entities do I follow on more than one platform" or "what's drifted since last
week" is doing exactly what the Facets page does, without a browser.

The scraper is the opposite case. It drives a **visible Chromium window the
user may have to log into**, at a concurrency of 3, with a 15-minute login
timeout. Nothing about that belongs behind a blocking tool call.

## Tools — the graph

| Tool | Params | Returns | Backs onto |
|---|---|---|---|
| `list_items` | `source?`, `kind?`, `limit?`, `offset?` | items with source + kind | `GET /api/items` |
| `get_item` | `id` | one item | `GET /api/items/:id` |
| `list_entities` | `kind?`, `limit?` | resolved entities | `GET /api/entities` |
| `get_entity` | `id` | one entity with its member items | `GET /api/entities/:id` |
| `entity_overlap` | — | pairwise facet overlap matrix (shared-host counts between facets) | `GET /api/facets/overlap` |
| `list_facets` | — | available facets | `GET /api/facets` |
| `get_facet` | `id`, `format?` (`json`\|`html`) | one facet's contents | `GET /api/export/facets/:id/facet.json` (or `…/facet.html` for `format=html`) |
| `list_categories` | — | categories and their assignments | `GET /api/categories` |
| `drift_recent` | `limit?` | drift summary per source (last-import time + removed count) | `GET /api/drift/recent` |
| `drift_source` | `source_type`, `since?` | removed items for one source since the given cutoff | `GET /api/drift/:source_type` |
| `list_items` | `from?`, `to?`, `date?` | items in a date window (`date` = `related` \| `published` \| `seen` \| `effective`) | `GET /api/items` |
| `timeline` | `granularity?`, `from?`, `to?`, `source?`, `kind?`, `top?` | the corpus as a time series, bucketed by day/week/month/quarter/year | `GET /api/timeline` |
| `import_runs` | `limit?` | the import ledger — what ran, when, how much moved | `GET /api/drift/runs` |
| `change_events` | `since?`, `event?`, `source?` | the append-only change log | `GET /api/drift/events` |

`entity_overlap` is the tool worth having above all the others — cross-source
presence is the question the whole entity-resolution layer exists to answer,
and it is one call.

## Tools — the scraper, start/poll only

| Tool | Params | Returns | Backs onto |
|---|---|---|---|
| `list_scraper_sites` | — | queued/crawling/crawled sites with status | `GET /api/scraper/sites` |
| `get_site_observations` | `id`, `limit?` | identity observations from a site | `GET /api/scraper/sites/:id/observations` |
| `enqueue_site` | `url`, `depth?` | site id | `POST /api/scraper/sites` |

**Never a blocking crawl tool.** A site crawl runs minutes to hours, opens a
real browser window, and may sit in `needs_login` waiting for a human for up to
`SCRAPER_LOGIN_TIMEOUT_MS` (15 min default). `enqueue_site` returns
immediately; `list_scraper_sites` is the poll. Up to `SCRAPER_CONCURRENCY`
(default 3) run at once.

## Resources

| URI | Contents |
|---|---|
| `multitudes://facets/overlap` | cross-source entities, cheap read |
| `multitudes://drift/status` | current drift |
| `multitudes://sources` | configured sources and their connection state |
| `multitudes://timeline/recent` | the last 90 days of the corpus, bucketed by month |
| `multitudes://ledger/changes` | what changed since the last run — the input to a daily adjust |

The last two exist because the intended consumer is a **daily assistant**: it
needs to ask "what changed since yesterday" and "how has my footprint been
shifting", both of which are questions about time and change rather than
about the graph.

## What must NOT be a tool

- **Everything under `/api/setup`.** `POST /api/setup/credentials/:source` and
  the OAuth start/callback pair carry live platform credentials. Those are
  entered by a human in Setup. No tool takes a token.
- **Everything under `/api/explore`.** The foreground explorer opens a real
  browser window for a human to log into. It is a human-in-the-loop survey
  instrument, not a query surface — an agent driving it would be asking for
  credentials it must not hold.
- **`DELETE /api/setup/credentials/:source`** — disconnecting a source silently
  stops future collection from it.
- **`DELETE /api/items/:id` / `DELETE /api/entities/:id`.** The graph is the
  archive; deletion is not a query operation.
- **`POST /api/entities/:id/assign` / `unassign`.** Entity resolution decisions
  are curation. They are cheap for a human to review in Facets and expensive to
  unpick if an agent bulk-assigns wrongly. Read the graph; let a person
  reshape it.

## Implementation note

`server/src/routes/` is already the whole HTTP surface and the client is a
separate Vue app, so an MCP server is a second consumer of the same routes
rather than new logic. Keep it that way — no direct DB access from the MCP
layer, or the two consumers will drift.
