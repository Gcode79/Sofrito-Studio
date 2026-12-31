# Sofrito Studio engineering

The commercial site runs from `pivot-site/`. Read `ops/OPERATING_SYSTEM.md` and the applicable procedure in `ops/sops/` before changing a customer journey. Compare the checkout with current GitHub main, open PRs and Astro's transferred work. Stop edits on overlapping scope and record the candidate and its owner.

Use an isolated branch, synthetic customer inputs and local Worker bindings. Keep secrets, lead details and customer identifiers out of logs, analytics, patches and review evidence. Preserve published terms and independent QA. The owner authorizes production releases and explicitly accepts handback.

For standalone quiz capture, run the checks and follow the release and recovery steps in [the quiz procedure](ops/sops/standalone-quiz.md). Treat acceptance as a committed lead. Email and audit fulfillment have separate evidence. Keep Digital Fix work with its existing implementation until its source and specification transfer.

## Verification gates

- The pre-commit hook (`.githooks/pre-commit`) runs `scripts/verify_all.py`, which scans the real tree (`pivot-site/src`, `pivot-site/public`, `scripts`). Activate it on a fresh clone: `git config core.hooksPath .githooks`.
- CI (`.github/workflows/ci.yml`) validates only — it never deploys. Production moves only through the upload-compare-flip procedure in `ops/sops/deploy.md`; `npm run deploy` is not used for production releases.
