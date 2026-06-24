# Multitudes

> *I contain multitudes.* — Walt Whitman

A personal homelab tool that ingests digital footprint — favourites, bookmarks, follows, subscriptions — and **splits it across your multiple identity facets**. The goal is to make a future de-platforming mechanical: name a few facets, let Multitudes cluster your external entities, then use that map to provision separate emails and accounts per facet.

## What it does

1. **Imports** your data from stock platforms (no extensions required):
   - Chrome bookmarks (JSON or HTML export)
   - GitHub stars
   - Bluesky follows
   - YouTube subscriptions
   - Facebook pages/groups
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
npm run dev               # start API on :3001
# in another terminal:
cd client && npm install && npm run dev   # start UI on :5173
```

`POST /api/facets/suggest` is the entry point for the clustering loop. It works without `ANTHROPIC_API_KEY` (heuristic-only fallback).

## Status

| Area | State |
|---|---|
| Connectors (Chrome JSON/HTML, GitHub, Bluesky, YouTube, Facebook) | ✅ done |
| Identity layer schema (`facets`, `entities`, `v_unassigned_entities`) | ✅ done |
| `db:backfill` (items → entities) | ✅ done (3,506/3,513 items linked) |
| `POST /api/facets/suggest` (heuristic + LLM; no-key path returns empty) | ✅ done |
| Suggest/accept/rename UI (FacetsView + entities endpoint) | ✅ done |
| Compact ItemsTable with "Dedupe by name" (exact-name cross-source collapse) | ✅ done |
| Cross-source LLM dedup (heuristic pre-merge + LLM confirm + apply via `POST /api/facets/merge`) | ✅ done |
| Browser inspector (deferred M003) | ⏸ later |

See `ISSUES.md` for the open items and `.gsd/REQUIREMENTS.md` for the full capability contract.
