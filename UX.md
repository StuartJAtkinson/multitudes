# UX conventions — multitudes

What's actually in the codebase. Not a wishlist. If a future change
disputes a line below, fix the line.

## Tokens (`:root` in `client/src/style.css`)

Ink:
- `--color-ink: #1a1a1a` — body text, default button label
- `--color-muted: #555` — secondary text (column headers, meta)
- `--color-faint: #666` — tertiary text (hints, timestamps, disabled labels)

Surfaces:
- `--color-surface: #fafafa` — page background, sidebar, hover rows, nested info panels
- `--color-surface-raised: #fff` — cards, modal bodies, tables
- `--color-surface-hover: #f8f8f8` — button hover, table-row hover
- `--color-ink-hover: #333` — primary-button hover

Rules + accent:
- `--color-rule: #e5e5e5` — all borders + dividers
- `--color-accent: #2563eb` — links, focus ring, `:selection` background

Semantic states (paired bg / border / strong where applicable):
- `--color-danger / -bg / -border / -strong` (red)
- `--color-success / -bg / -border` (green)
- `--color-warning / -bg` (amber)
- `--color-info / -bg` (blue)
- `--color-violet / -bg` (Wikidata-source category tint)
- `--color-pink / -bg` (media kind tint)

Notice family (warm warning panels):
- `--color-notice-border: #fed7aa`
- `--color-notice-meta: #9a3412`
- `--color-notice-bg: #fff7ed` (paired with the border)
- `--color-notice-fg: #7c2d12` (panel text; meta above is for `<code>`/`.drift-meta`)

Scrollbar:
- `--color-scrollbar-track / -thumb / -thumb-hover`

## Type scale

Base 16px on `<html>`; everything else is `rem`:
- `0.625rem` (10px) — `.obs-kind`, `.seed-overflow`, tiny tags
- `0.6875rem` (11px) — `.dedupe-confidence`, `.settings-hint code`
- `0.7rem` (11.2px) — `.status-pill`, `.btn-tiny`, `.settings-hint`
- `0.75rem` (12px) — table headers, all small meta + pills + secondary buttons
- `0.8rem` (12.8px) — field labels in `.fields` / `.token-fallback`
- `0.8125rem` (13px) — `.empty-suggestions-msg`, `.diagnose-panel`, `.collapsed-hint`, `.row-count`
- `0.875rem` (14px) — body text in panels, `.items-table`, `.btn-secondary`, `.btn-tiny` variants, `.obs-label`
- `0.9rem` (14.4px) — `.setup-intro`
- `1rem` — suggestion header
- `1.05rem` — Georgia H2/H3 in setup-card / settings-header
- `1.125rem` — Scraper `<h2>`
- `1.25rem` — modal `<h2>`
- `1.5rem` — page header `<h1>`
- `1.75rem` — facet-main `<h1>`
- `2rem` — init overlay `<h1>`

Deliberate `px` font-sizes (icon glyphs that shouldn't scale with browser font-size):
- `.icon-btn` (18px), `.modal-close` (24px). Don't change unless you mean it.

## Border-radius scale

- `3px` — chip / code / tag inline (`.obs-kind`, `.seed-overflow` `<code>`, `.suggestions-meta` `<code>`, `.empty-suggestions-msg` `<code>`, `.settings-hint` `<code>`, `.diagnose-panel` `<code>`)
- `4px` — `.btn-icon`, `.email-value`, `.seed-list`, `.facet-list li`, `.row-action`
- `6px` — buttons, cards, forms, `.new-facet-form`, `.suggestion-item`, `.dedupe-item`, `.token-fallback`, `.drift-banner`-inner
- `8px` — larger cards + panels (`.facet-settings`, `.card` ScraperView, `.dedupe-panel`, `.notice`, `.overlap-status`)
- `12px` — setup-modal shell + `.setup-card`
- `999px` — pill (full rounded)

## Spacing scale

`4 / 6 / 8 / 10 / 12 / 14 / 16 / 18 / 20 / 22 / 24 / 32 / 48 px` in raw values across components.
Not tokenized; matches the same steps already in use everywhere. New spacing should pick a step that already exists in the file being edited.

Padding for primary surfaces:
- Card body: `12px 16px` (`.dedupe-panel`), `16px 18px` (`.facet-settings`), `16px` (ScraperView `.card`), `20px 22px` (`.setup-card`)
- Notice body: `10px 16px`
- Table cell: `8px 12px`
- Form field: `8px 10px`

## Surface patterns

- **Page background**: `--color-surface`. Cards on top: `--color-surface-raised` with `1px solid var(--color-rule)`.
- **Sidebar**: `--color-surface` background, `1px solid var(--color-rule)` right border (FacetsView).
- **Header**: `--color-surface-raised` background, `1px solid var(--color-rule)` bottom border.
- **Table header row**: `--color-surface` background, `--color-muted` text, `0.75rem` uppercase `0.04em` letter-spacing.
- **Modal**: fixed overlay, `--color-surface` body, `--color-surface-raised` header + footer with `--color-rule` separators, 12px shell radius.

## Notice panel pattern

`.notice` (global) is the canonical warm warning panel. Three semantic variants:
- **default** — `--color-notice-bg` + `--color-notice-border` + `--color-notice-fg` text, `8px` radius, `10px 16px` padding
- **`.notice.error`** (ScraperView) — `--color-danger-bg` + `--color-danger-border` + `--color-danger-strong` text
- **`.notice.muted`** (DriftBanner loading state) — `--color-surface` + `--color-rule` border + `--color-faint` text + italic

Used by `DriftBanner`, `SetupCard .diagnose-panel`, `FacetsView .suggestions-panel`, `ScraperView .site-action`.

## Nested-info panel pattern (cool-tinted, now collapsed to neutral)

Per CONSIDERATIONS resolution 2026-09-04: `.dedupe-panel`, `.dedupe-item`, `.token-fallback` use the same neutral tokens as `.facet-settings` and the sidebar. Distinguishes from `.notice` by *not* being warm — no new tokens needed; the warm/cool split is implicit (warm = call to action via `.notice`; cool = nested info via neutral).

## Pill / chip conventions

- `.pill` (FacetsView channels) — `999px` radius, `0.75rem`, 3 states: unset / `.needed` (success) / `.unnecessary` (neutral + line-through)
- `.src-pill` (ItemsTable) — `10px` radius, per-source brand colours from `sourceMeta.ts` (intentional, NOT tokenized)
- `.kind-pill` (FacetsView entity kinds) — `999px`, four hues: `.person` info, `.business` warning, `.product` success, `.media` pink
- `.dedupe-confidence` (FacetsView) — three hues: `.confidence-high` success, `.confidence-medium` warning, `.confidence-wikidata` violet
- `.obs-kind` (ScraperView) — `3px` radius, four hues mirroring `.kind-pill`: `.follow` info, `.like` danger, `.saved` warning, `.profile_meta` violet
- `.status-pill` (SetupCard) — `.ok` success, `.none` neutral faint

## Trailing action groups

Every "Dismiss / Accept" / "Cancel / Save" / "Close / Refresh" pair uses `display: flex; gap: 6px; justify-content: flex-end`. Applies to:
- `.new-facet-actions` (FacetsView), `.suggestion-actions` (FacetsView), `.modal-footer` (SetupView).

`SetupCard`'s `.actions` is **not** a trailing group either — it's a left-aligned card toolbar (`display: flex; gap: 6px; align-items: center`), primary first (Save / Connect / Upload & import), then Test, then Forget.

`ScraperView`'s `.add-actions` is **not** a trailing action group — it's a toolbar (`.hint-toggle` + `.depth-toggle` + primary button) laid out with `display: flex; justify-content: space-between`.

## Button hierarchy

- **Primary** (`.btn-primary`, `--color-ink` bg / `--color-surface-raised` text). Default `padding: 6px 12px`, `font-size: 0.875rem`. Hover `--color-ink-hover`. Disabled `--color-faint`.
- **Secondary** (`.btn-secondary`, `--color-surface-raised` bg / `--color-rule` border). Hover `--color-surface-hover`.
- **Danger** (`.btn-danger`, `--color-danger` text / border). Hover `--color-danger-bg`. Inherits from `.actions button` in SetupCard.
- **Icon** (`.btn-icon`, 24×24 square, `--color-faint`). Hover `--color-surface-hover`. Used for the queue-row "×" in ScraperView.
- **Round icon** (`.icon-btn`, 28×28 circle, `50%` radius, `--color-faint` via 1px rule + `--color-rule` border). Used for the sidebar "+" new-facet button in FacetsView.
- **Row action** (`.row-action`, inline, `--color-faint` text, 3px radius). Hover `--color-rule` background + `--color-ink` text. `.danger` variant: hover `--color-danger` bg + `--color-surface-raised` text. Used for facet row ✎/× and entity row ✎/↩.

## Typography accent

Headings (`h1`/`h2`/`h3`) use `'Georgia', serif` weight 400 across App.vue, SetupView, SetupCard, and FacetsView. Body / UI text uses the inherited system stack.

Second heading style — **card / panel titles** (decided 2026-10-10, option A in `shots/heading-faces.png`): inherited sans stack, bold (600–700). Used by ScraperView's card `h2` (1.125rem, 600) and FacetsView `.suggestions-header h3` (1rem, default bold). Page, modal, sidebar and SetupCard titles stay Georgia 400. `.observations h3` (ScraperView) is a small-caps-style label (0.8125rem, 600, uppercase, `--color-faint`), not a heading face.

## Off-token surfaces (intentional)

`sourceMeta.ts` — per-source brand colours for `.src-pill`. Deliberately NOT in `:root`; the comment in `style.css` is explicit about this.
