# Issues — Multitudes

## Open

## Resolved
- [x] **Heuristic clustering has no self-check** — pure functions `heuristicCluster`, `heuristicPreMerge`, `isPrefixCollision`, `clusterByCosine` in `server/src/ai/cluster.ts` (roadmap Phase 2 "Heuristic clustering") are untested; add a `cluster.test.ts` assert check *(found 2026-10-09)* — auto-continue *(resolved 2026-10-09)*
- [x] **AES-GCM credential store has no self-check** — `server/src/auth/oauthStore.ts` `saveToken`/`loadToken` encrypt/decrypt (roadmap Phase 1 "AES-GCM at rest") has no test; add a `tsx`-runnable assert check for round-trip + tampered-ciphertext rejection, like `server/src/connectors/importers.test.ts` *(found 2026-10-09)* — auto-continue *(resolved 2026-10-09)*
- [x] **Feature complete** — Multitudes imports bookmarks/stars/follows/subscriptions from 13 sources via an encrypted per-source credential store, models each external entity once, clusters them into identity facets (heuristic + LLM), and exports/provisions per-facet dossiers, accounts and Fastmail identities. *(assessed 2026-10-09)*

## Needs input (Auto Continue)
*Left by Auto Continue 2026-10-09 — decide these, then clear CONSIDERATIONS.md.*
- multitudes is feature-complete (2b6675c) and Auto Continue keeps cycling empty UX/docs/complete phases. Bench it, or queue a new milestone in ROADMAP.md?
