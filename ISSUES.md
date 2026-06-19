# Issues — multitudes (data-reclaimer)

## Open
- [ ] **Verify Multitudes identity-layer migration** — added `facets` + `entities` tables and `items.entity_id` to `schema.sql`; not yet run (Postgres on :5434 was down). Run `npm run db:migrate` once the DB container is up. *(found 2026-06-19)*

## Resolved
- [x] **Uncommitted `.gsd.migrating/` deletions** — committed the ~160 deletions; gitignored `.gsd.backup/` and `.gsd.migrating/` so GSD cruft stays local. *(resolved 2026-06-19)*
- [x] **2026-06-06 maintenance-banner check** — repo is local-only (no remote, so no `git.homelab` exposure), commits work (GSD snapshot commits post-date the identity change), and `npm run build` (tsc) passes clean. Deleted `SESSION-NOTE-2026-06-06.md` (it contained only the banner). *(resolved 2026-06-12)*
