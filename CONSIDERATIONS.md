

## Cosmetic drift

- **UX.md drift: 9 cosmetic sites (moved from ISSUES 2026-10-03, not defects)** — `SetupCard.vue`'s `.actions { gap: 8px }` should be `6px` per the documented convention; `.btn-tiny` (SetupCard) and `.btn-small` (FacetsView) disagree on padding; Two form-field sites use `padding: 8px` instead of the documented `8px 10px`; `.suggestions-meta` uses warm-orange `--color-notice-meta` on two neutral panels; `SetupCard.vue:134` error toast still uses the old "Failed to X" sentence structure; Counts in `FacetsView.vue` are not pluralised; `SetupView.vue`'s modal-footer button order is reversed against the documented convention; `SetupCard.vue`'s `<p class="settings-hint">` has no scoped CSS so it renders at body 1rem / `--color-ink` instead of the documented 0.7rem / `--color-faint`; `.entity-chip` and `.dedupe-mergee` use 12px radius when UX.md reserves 12px for "setup-modal shell + `.setup-card`" only. Full site lists are in git history of ISSUES.md.
