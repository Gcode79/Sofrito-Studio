# MER-007 Evidence Manifest

## Candidate Identity

- **Branch:** `fix/mer-007-contrast`
- **Base commit:** `086a673a` (detached HEAD, SofritoStudio)
- **Source branch:** `fix/mer-007-contrast-completion` (remote, origin)
- **Excluded candidate:** `gpt/mer-007-quiz-contrast` — contaminated with unrelated MER-001 changes (billing.js, worker.js, migrations, CI config); not a clean MER-007 implementation
- **Excluded change:** Mise Portal portfolio card copy edit (pre-existing in `806bd05`, not MER-007-related); reverted in this branch

## Source File SHA-256 (working tree, post-fix)

| File | SHA-256 |
|------|---------|
| `pivot-site/public/index.html` | F23B552F435F742BD16A38EE9ABA086DB90670497CDA25785A4E0C8E881A2331 |
| `pivot-site/public/quiz.html` | C2B094458A5D5CDE3A7A9876F913B9C1A9BFCB45B61655AC0963F2BCA77CE24A |
| `pivot-site/public/css/theme.css` | 12F45BE2C07646CBA724E6BEA7CFD51B05C38688CFA2D90E51711AACFD879281 |
| `pivot-site/public/js/feeling.js` | 3FB25202FDF4C065B2D3CE359174981A17B949F424E3E62EBCE0296A79C0FF1D |
| `.gitignore` | (QA evidence exceptions only) |

## QA Evidence Artifacts

| Artifact | Location | SHA-256 | Result |
|----------|----------|---------|--------|
| QA README | `qa/MER-007/README.md` | staged | Documents suites A–F, limits, harness notes |
| SHA256SUMS | `qa/MER-007/evidence/SHA256SUMS` | staged | Baseline + post-fix evidence hashes |
| Baseline results (JSON) | `qa/MER-007/evidence/baseline-pre-fix/results.json` | 703cde99c6cc4760b4cca1e8dbb8acbc82685e11a51197b1e658023fbab731a5 | 26/40 pre-fix |
| Baseline results (log) | `qa/MER-007/evidence/baseline-pre-fix/results.log` | b1d8babc2e7ef47b9849a254b0f9de65554a66c786c133c813448a379c5f2483 | 26/40 pre-fix |
| Post-fix results (JSON) | `qa/MER-007/evidence/post-fix/results.json` | e22d9759f2928b4804328be15cfdc626d08cff47047752bb40f1c107e26aefd3 | 66/66 post-fix |
| Post-fix results (log) | `qa/MER-007/evidence/post-fix/results.log` | aef7967936c9c24c8de9a10b4cc76016fe4d58ec79a8e5973c7cd7e984d09819 | 66/66 post-fix |
| Harness: contrast.mjs | `qa/MER-007/harness/contrast.mjs` | staged | WCAG contrast engine |
| Harness: behavior.mjs | `qa/MER-007/harness/behavior.mjs` | staged | Playwright behavioral suite |
| Harness: server.mjs | `qa/MER-007/harness/server.mjs` | staged | Local static test server |
| Independent QA results (JSON) | `qa/MER-007/harness/evidence/2026-12-21T07-10-57/results.json` | staged | Independent run: 66/66 passed, 0 failed |
| Independent QA results (log) | `qa/MER-007/harness/evidence/2026-12-21T07-10-57/results.log` | staged | Independent run: 66/66 passed, 0 failed |

## Contrast Verification (WCAG 2.2)

| Pair | Before | After | Required | Result |
|------|--------|-------|----------|--------|
| Quiz start/next button (`#ea580c` → `#c2410c` on #fff) | 3.56:1 | 5.18:1 | 4.5:1 | FAIL → PASS |
| Standalone quiz start/next (`#e4572e` → `#b0421f` on #fff) | 3.68:1 | 5.76:1 | 4.5:1 | FAIL → PASS |
| Standalone quiz kicker/score (`#e4572e` → `#b0421f` on paper) | 3.62:1 | 5.66:1 | 4.5:1 | FAIL → PASS |
| Standalone quiz brand (`#e4572e` → `#b0421f` on cream) | 3.34:1 | 5.22:1 | 4.5:1 | FAIL → PASS |
| Light theme `.text-orange-400` (`#ea580c` → `#c2410c`) | ~3.33:1 | 4.85:1 | 4.5:1 | FAIL → PASS |
| Light theme status ok (`#4ade80` → `#15803d`) | N/A | 5.02:1 | 4.5:1 | N/A → PASS |
| Light theme status err (`#f87171` → `#b91c1c`) | N/A | 6.47:1 | 4.5:1 | N/A → PASS |

## Test Commands

```sh
# Contrast math (no browser, pure Node)
node qa/MER-007/harness/contrast.mjs

# Full behavioral suite (Playwright + Chromium, all non-localhost requests aborted)
node qa/MER-007/harness/behavior.mjs
```

**Environment:** Node v26.15.0, Playwright 1.66.1, Chromium 156.0.8078.4, headless.

## Behavioral QA Results (Independent Run)

**66/66 passed, 0 failed** across suites:

- **A** Homepage dark theme: quiz start 5.18:1, next 5.18:1, send 7.89:1, scoreboard accents 5.59:1, focus-visible outline declared
- **A2** Light theme: `.text-orange-400` renders `#c2410c` at 4.85:1, light theme toggle verified
- **B** Application dialog (desktop 1440px): immediate focus on close button, `role=dialog`/`aria-modal`/`aria-label`, scrim `aria-hidden`, background `inert` isolation, Tab/Shift+Tab focus trap wrap, Escape close + focus restoration, card re-inert + `aria-hidden`, closed card not tabbable, rapid open/close no stale focus, reopen x3 consistency across all three exit paths
- **C** Mobile 375px: focus, restoration, no horizontal overflow
- **D** Reduced motion: honored, immediate focus, restoration
- **E** Standalone `quiz.html`: start 5.76:1, kicker 5.66:1, brand 5.22:1, send 7.89:1, next 5.76:1, score 5.66:1, display em 3.34:1 (large text, 3:1)
- **F** Light theme completion: lede 7.54:1, scoreboard panel 4.98–14.97:1, quiz kicker 5.05:1, question 17.28:1, answer buttons 13.22–14.89:1, next 5.18:1, dialog title 19.54:1, status tokens `#15803d`/5.02:1 and `#b91c1c`/6.47:1

## Rollback Instructions

Revert to base commit `086a673a`:

```sh
git checkout 086a673a -- pivot-site/public/index.html pivot-site/public/quiz.html pivot-site/public/css/theme.css pivot-site/public/js/feeling.js .gitignore
git rm -r qa/MER-007/
git commit -m "revert(MER-007): restore pre-fix contrast and focus behavior"
```

Or revert the entire branch:

```sh
git reset --hard 086a673a
git branch -D fix/mer-007-contrast
```

## Commercial Functionality Preservation

- Lead capture (`POST /api/contact`) preserved: Turnstile token added as `turnstile_token` field; existing fields unchanged
- Quiz submission flow unchanged: start → answer → next → result → send
- Customer recovery behavior: token reset on failed send (fresh Turnstile challenge on retry); same submit_key returns stored receipt for duplicate submissions
- No live customer communications, no financial side effects, no network to production (all non-localhost requests aborted in QA)
- Synthetic test data only
