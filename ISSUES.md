# Issues — multitudes (data-reclaimer)

## Open
- [ ] **Verify Multitudes identity-layer migration** — added `facets` + `entities` tables, `items.entity_id`, and `v_unassigned_entities` view to `schema.sql`; not yet run (Postgres on :5434 was down at last commit). Run `npm run db:migrate` once the DB container is up. *(found 2026-06-19)*
- [ ] **Backfill items → entities** — `npm run db:backfill` will populate `entities` from existing `items` (per-source URL→name heuristic + title for chrome), then set `items.entity_id`. Untested: DB still down. Cross-source dedup (same band on github+youtube+bandcamp collapsing to one entity) is intentionally left to the LLM suggest pass. *(found 2026-06-19)*

## Resolved
- [x] **Make schema.sql idempotent for re-runnable migrate** — wrapped `source_type` enum in `DO $$ ... EXCEPTION WHEN duplicate_object`, added `DROP TRIGGER IF EXISTS` before each `CREATE TRIGGER`, and moved the `::int` cast inside `SUM` so COALESCE aligns types. `npm run db:migrate` can now be re-run safely once the DB container is back up. *(resolved 2026-06-22)*
- [x] **Doc cleanup for Multitudes rebrand + identity layer** — rewrote `.gsd/PROJECT.md` (was "Data Reclaimer", M003 active → Multitudes identity layer active), `.gsd/REQUIREMENTS.md` (R008/R009/R010 validated, added R-Entity/R-Facet/R-Suggest/R-Backfill/R-ChromeHTML, R012 promoted from out-of-scope to deferred), `.gsd/STATE.md` (active milestone = identity layer), and added a tracked `README.md` so the commit isn't empty (live `.gsd/*.md` are gitignored). *(resolved 2026-06-21)*
- [x] **Uncommitted `.gsd.migrating/` deletions** — committed the ~160 deletions; gitignored `.gsd.backup/` and `.gsd.migrating/` so GSD cruft stays local. *(resolved 2026-06-19)*
- [x] **2026-06-06 maintenance-banner check** — repo is local-only (no remote, so no `git.homelab` exposure), commits work (GSD snapshot commits post-date the identity change), and `npm run build` (tsc) passes clean. Deleted `SESSION-NOTE-2026-06-06.md` (it contained only the banner). *(resolved 2026-06-12)*
