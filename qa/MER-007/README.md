# MER-007 behavioral accessibility verification

Completes MER-007 beyond source-level verification of the four corrections
(`4ee9e8b` quiz button contrast, `f6bce2d` closed-dialog isolation and stale
focus, `a35c58e` light-theme orange text, `7829d0e` modal background isolation
and immediate focus) with rendered, behavioral verification, and implements the
remaining AA failures the rendered audit exposed.

## Result

- Baseline (pre-fix tree, `7829d0e` as-is): 26/40 — the four commits' behavior
  verified working; 7 genuine rendered contrast failures confirmed (5 in
  `quiz.html`, 2 in the light-theme scoreboard), plus 3 harness artifacts that
  were fixed in the harness itself (documented below).
- Post-fix (commit `3fab1d0` + this evidence): **66/66 passed, 0 failed.**

## What was verified behaviorally

Suites (see `evidence/post-fix/results.log`):

- **A** homepage dark theme: quiz start/next buttons 5.18:1, green send button
  7.89:1, scoreboard ember accents 5.59:1, focus-visible outline declared.
- **A2** light theme: `.text-orange-400` renders `#c2410c` at 4.85:1.
- **B** application dialog (desktop 1440px): immediate focus on close button,
  `role=dialog`/`aria-modal`/`aria-label` semantics, scrim `aria-hidden`,
  background `inert` isolation, Tab and Shift+Tab focus-trap wrap, Escape
  close + focus restoration to invoker + card re-inert + `aria-hidden`, closed
  card not tabbable, rapid open/close stale-focus regression (700ms window),
  reopen x3 consistency across all three exit paths (close button, scrim,
  Escape).
- **C** mobile 375px: focus, restoration, no horizontal overflow.
- **D** reduced motion: honored; immediate focus; restoration.
- **E** standalone `quiz.html`: all achiote pairs now 5.22–5.76:1; large
  display em keeps brand `--achiote` at 3.34:1 (passes 3:1 large-text);
  green send button 7.89:1.
- **F** light-theme completion: `.fq-*` quiz cluster 5.05–17.28:1, `.pf`
  scoreboard dark panel 4.98–14.97:1, dialog dark card 7.63–19.54:1,
  send-status tokens `#15803d`/`#b91c1c` at 5.02/6.47:1.

Recorded audit pairs recomputed exactly (WCAG 2.2 relative luminance):
`#EA580C`/white 3.56, `#E4572E`/white 3.68, `#16A34A`/white 3.30,
`#C2410C`/white 5.18. `#16A34A` no longer appears in `public/`.

## Fixes implemented (commit `3fab1d0`)

1. `pivot-site/public/quiz.html` — added `--achiote-ink:#B0421F` (same hue,
   14.5°, darkened achiote) for `.brand span`, `.kicker`, `.score`, `.next`,
   `.start-btn`; progress fill moved to brand green (`--green`) for the 1.4.11
   state-indicator threshold. Large display `em` keeps `--achiote` (passes as
   large text; preserves brand vibrancy).
2. `pivot-site/public/css/theme.css` — light-theme remap for the raw-hex
   dark-first `.fq-*` quiz cluster (previously rendered light-on-light:
   white headings on paper, ember 3.33:1); explicit dark editorial panel for
   `.pf` in light theme; AA send-status custom properties.
3. `pivot-site/public/index.html` — send-status colors now read theme-aware
   `--fq-status-ok`/`--fq-status-err` instead of hardcoded dark-theme hexes.

## Reproduction

Requirements present on the verification host (no installs performed for QA):

- Node 26.x
- Playwright 1.66.1 (npx cache:
  `C:\Users\josho\AppData\Local\npm-cache\_npx\e41f203b7505f1fb\node_modules\playwright`)
- Chromium 156.0.8078.4 (ms-playwright cache `chromium-1248`)

```sh
# from this directory
node harness/contrast.mjs          # WCAG pair recomputation (no browser)
node harness/behavior.mjs          # full suite; writes evidence/<ts>/
```

The harness serves `pivot-site/public` over loopback (port 8471), aborts every
non-localhost request (analytics, Turnstile, fonts), uses synthetic inputs
only, and performs no form submissions. Paths at the top of `behavior.mjs`
point at the worktree and caches used for this run; adjust them to rerun
elsewhere.

## Harness notes (provenance)

- The baseline run contained three harness bugs, fixed before the post-fix
  run: (1) the large-text threshold read the wrong font-object keys, so the
  44px display `em` was graded against 4.5:1 instead of 3:1; (2) the quiz walk
  re-clicked start after the quiz had begun; (3) blocked-external-resource
  console noise was counted as failure. Baseline failures E1/E2/E3/E5/E6 and
  the light-theme A5/A6 findings were genuine product defects, unaffected by
  those bugs.
- `/api/founding-status` returns 404 under the static test server (Worker-only
  endpoint); the page handles it gracefully and the harness classifies it as
  an expected static-server limitation, not an asset failure.
- `E5` (quiz.html next button) is measured after the result screen replaced
  it; computed styles remain valid for the pair.
- Contrast math: WCAG 2.2 relative luminance, `(L1+0.05)/(L2+0.05)`, alpha
  compositing over the resolved effective background. Automated AA screening
  only — it is not a full WCAG conformance claim; assistive-technology
  behavior remains unverified.

## Limits

- Producer verification only; independent QA not performed here.
- Real screen readers, real assistive technology, live Turnstile, real
  submissions and provider delivery are out of scope (no network, no live
  data, no expenditures).
- Release remains owner-authorized per `ops/OPERATING_SYSTEM.md` and
  `ops/sops/standalone-quiz.md`.