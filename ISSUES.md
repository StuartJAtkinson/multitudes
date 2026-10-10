# Issues — Multitudes

## Open

## Resolved
- [x] **Heading faces A or B** — decided A: kept sans-serif bold on ScraperView card h2 + FacetsView `.suggestions-header h3`; documented it in UX.md as the card/panel-title heading style (no code change). *(resolved 2026-10-10)*
- [x] **Visualise heading-face drift (ScraperView h2 / FacetsView .suggestions-header h3)** — rendered A (sans bold, today) vs B (Georgia 400) beside a SetupCard reference in `shots/heading-faces.png` (source `shots/heading-faces.html`); pick-A-or-B question filed in CONSIDERATIONS.md. *(resolved 2026-10-10)*
- [x] **Bench feature-complete multitudes or queue a milestone?** — implemented in atelier-harness: a feature-complete project is dropped from the Auto queue (in-run after a clean `complete` turn; at staging via `meta::feature_complete`), documented as a requirement in `docs/auto-continue.md`. *(resolved 2026-10-10)*
- [x] **Heuristic clustering has no self-check** — pure functions `heuristicCluster`, `heuristicPreMerge`, `isPrefixCollision`, `clusterByCosine` in `server/src/ai/cluster.ts` (roadmap Phase 2 "Heuristic clustering") are untested; add a `cluster.test.ts` assert check *(found 2026-10-09)* — auto-continue *(resolved 2026-10-09)*
- [x] **AES-GCM credential store has no self-check** — `server/src/auth/oauthStore.ts` `saveToken`/`loadToken` encrypt/decrypt (roadmap Phase 1 "AES-GCM at rest") has no test; add a `tsx`-runnable assert check for round-trip + tampered-ciphertext rejection, like `server/src/connectors/importers.test.ts` *(found 2026-10-09)* — auto-continue *(resolved 2026-10-09)*
- [x] **Feature complete** — Multitudes imports bookmarks/stars/follows/subscriptions from 13 sources via an encrypted per-source credential store, models each external entity once, clusters them into identity facets (heuristic + LLM), and exports/provisions per-facet dossiers, accounts and Fastmail identities. *(assessed 2026-10-09)*

## Needs input (Auto Continue)
*Left by Auto Continue 2026-10-10 — decide these, then clear CONSIDERATIONS.md.*
- Headings drift: `ScraperView.vue:245` h2 is sans-serif weight 600 and `FacetsView.vue:723` `.suggestions-header h3` is sans-serif bold, while all other h1/h2/h3 are Georgia weight 400. Should these two become Georgia 400, or should sans-serif 600 be documented as a second heading style for card and panel titles?
