# Migrations — numbering and provenance

Applied D1 migrations, in order. Each file is applied exactly once to production
by `wrangler d1 migrations apply` (manual, never from CI). Do not renumber,
edit, or re-apply an applied file.

| File | Applied in production | Notes |
|---|---|---|
| 0001 – 0019 | before Dec 22, 2026 | baseline through invoice protocol version |
| 0020 | **never** — gap | no file exists. Reserved number, see below |
| 0021 – 0024 | Dec 22, 2026 | revenue net views; rate-limit counters; credit basis + backfill |
| 0025 – 0028 | Dec 25, 2026 (with Worker v238) | dispute closures, reconciliation, payment disputes, unresolved disputes |
| 0029 | **not landed** — reserved | reserved for a future CSP / security-header change; no file exists |

Worker v239 (Dec 31, 2026) added **no** migration.

## Why there are gaps

- **0020** was a candidate for an undeployed change that was never shipped.
  The number was not reused. Do not create `0020_*.sql` here: production has no
  record of it, and a file under that name would look applied when it is not.
- **0029** is reserved for the CSP enforcement change. It is not a migration
  because the current CSP is `Content-Security-Policy-Report-Only` in
  `public/_headers`. Only add a migration if the change needs one.

## Rules

1. Next new migration takes the next free number after the highest file here,
   and must be recorded in this table in the same change.
2. Regenerate `pivot-site/schema.sql` after any migration change:
   `node pivot-site/scripts/gen-schema-snapshot.mjs`. CI fails if the snapshot
   is stale.
3. Verify the production ledger (`d1_migrations`) with the owner before applying.
   The repo cannot see production state.
