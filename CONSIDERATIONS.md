# Considerations — multitudes

*Cleared 2026-08-16 — all three prior bullets resolved. Decisions
recorded in `ISSUES.md` under "UX decisions (2026-08-16)":
shared `.notice` class, design tokens in `style.css`, verb = "Forget"
in `SetupCard.vue`.*

---

(New considerations get appended below as `- ` bullets.)

- `chore: rename client to multitudes, drop vite proxy` committed locally (`c5a1cd0`) but `git push` failed: `Could not resolve host: github.com`. No network in this environment — commit needs to be pushed manually, or re-run when network is available.

### P2 — open issue triage (2026-08-17)

- **Scraper worker concurrency** *(P2 issues, found 2026-08-16)* — worker is single-threaded; only one Chromium tab opens at a time. Original resolution note said "punt until there's a backlog or the user explicitly opts in". **No change made.** Open question: do we (a) gate on real backlog (defined how: e.g. queue depth > 50, or run taking > 5 min), (b) opt in opportunistically (e.g. when parallelism is already free in Playwright contexts), or (c) leave deferred until the user asks. Picking the trigger threshold is the human decision.

### UX analysis (2026-08-17) — open design calls

- **Semantic colour tokens vs. ad-hoc palettes.** The August-16 token migration standardised neutrals (`--color-ink`, `--color-rule`, `--color-surface*`, `--color-accent`) but left semantic colours (`#dc2626` danger, `#dcfce7/#166534` success, `#fef3c7/#92400e` warning, `#dbeafe/#1e40af` info) hardcoded wherever they're used. There are now 6 distinct situations needing a semantic token (toast variants, danger borders, .notice text, status pills, dedupe-conf, kind-pill). **Decision:** introduce `--color-danger`, `--color-danger-bg`, `--color-success`, `--color-success-bg`, `--color-warning`, `--color-warning-bg`, `--color-info`, `--color-info-bg` in `:root`, or keep the current "Tailwind-style colour pairs" approach and let each call site pick what looks right. The token route gives consistency for free; the Tailwind-style route gives per-use flexibility. Pick one before the ISSUES items above get fixed.
- **`kind-pill` (entity taxonomy) vs. `dedupe-conf` (LLM confidence) sharing palettes.** These are conceptually unrelated but currently use identical colour pairs (`#dcfce7/#166534` etc.). **Decision:** (a) keep them as the same "this is the success/info palette" and just rename the classes so the duplication is deliberate, (b) split them — give kind-pills a brand-neutral taxonomy (e.g. all greys with one accent) and keep dedupe-conf on the warm semantic colours, (c) move both into the semantic tokens from the previous bullet.
- **`SOURCE_META` source colours.** Per-source brand hex (`#0f172a` Github, `#1185fe` Bluesky, `#fee2e2` YouTube, etc.) read as authentic but visually noisy in a 3,500-row table. **Decision:** swap to a 4–6 token palette (e.g. neutral grey default + 3 brand-accent tiers — "social", "media", "tech") for the table render and reserve the per-source brand colours for the SetupView credential cards where they identify the connector.
- **Heading-size hierarchy.** `FacetsView.vue:605 .sidebar-header h2` sets `font-size:1.25rem` while every other heading inherits the default. **Decision:** either accept the size difference as "sidebar is a label, main is a title" (then make it explicit in a `--font-size-h2` token) or align to the inherited size for full consistency.

