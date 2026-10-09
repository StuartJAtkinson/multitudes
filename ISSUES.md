# Issues — Multitudes

## Open

## Resolved
- [x] **Heuristic clustering has no self-check** — pure functions `heuristicCluster`, `heuristicPreMerge`, `isPrefixCollision`, `clusterByCosine` in `server/src/ai/cluster.ts` (roadmap Phase 2 "Heuristic clustering") are untested; add a `cluster.test.ts` assert check *(found 2026-10-09)* — auto-continue *(resolved 2026-10-09)*
- [x] **AES-GCM credential store has no self-check** — `server/src/auth/oauthStore.ts` `saveToken`/`loadToken` encrypt/decrypt (roadmap Phase 1 "AES-GCM at rest") has no test; add a `tsx`-runnable assert check for round-trip + tampered-ciphertext rejection, like `server/src/connectors/importers.test.ts` *(found 2026-10-09)* — auto-continue *(resolved 2026-10-09)*
