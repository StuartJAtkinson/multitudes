# UX conventions — discord-transcriber

Only `webapp/` has a visual UI (`webapp/static/style.css`, no tokens/variables — raw hex). The recorder bot's only "UI" is Discord replies.

## Colours (as used)
- Text `#1c1c1c`, page `#fafafa`, muted text `#555` / `#777` / `#888` / `#999`.
- Borders `#ddd` / `#ececec`; table header bg `#ececec`, header rule `#ccc`.
- Primary/link blue `#1a4ea0` (session links, Save, Transcribe step).
- Record button red `#c0392b`; error/missing red `#b00` on `#fdf0f0`.
- Done tick green `#2f8f4e`; running amber `#856404`; zero-events `#b8860b`.
- Step buttons: white bg, coloured border + text per step — Clean green `#3a6b1d`, Transcribe blue `#1a4ea0`, Summarise purple `#5d3a9e`, VTT brown `#7a5a12`, Retry red `#a03030`.
- Capture pills: split green `#2f6b42`, app purple `#56409a`, mic olive `#7a6a30`, single? amber `#966a12`, none `#bbb`.

## Spacing / type
- rem-based. Cell padding `0.55rem 0.6rem`; header `0.5rem 0.6rem`.
- Body table `0.9rem`; headers `0.78rem` uppercase, `0.04em` tracking; pills/tags `0.7rem` uppercase.
- Radii: `3px` pills/small controls, `4px` step/window buttons, `6px` record button, `8px` empty-state box.

## Layout & controls
- List view is one table: rotated Year/Month/Day gutter (rowspan) → Time → Session → Capture → Start→End → one column per pipeline step.
- Each step's button lives in its own column on rows where it can run: `▶ <Step>` to run, `↻ Retry` after an error, a quiet italic reason when blocked, `✓` (or a count) when done. Fixed `7.5rem` column width.
- Column-wide actions (`pull all`) sit inside that column's header.
- Detail view reuses the same `.step-btn .step-<key>` buttons and `▶ <Step>` labels; its status line names steps as the columns do (Clean / Transcribe / Summarise).
- Nothing auto-runs; every step is a deliberate click.

## Terminology
- Pipeline steps: Clean, Transcribe, VTT log (button "Pull log"), Summarise. Internally the summarise step is `analyse` (`analyseState`, `.step-analyse`).
- Capture modes: `split`, `app`, `mic`, `single?`. Source tag: `discord` / `mic`.
