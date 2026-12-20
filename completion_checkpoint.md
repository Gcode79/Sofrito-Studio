# Requirement-to-Evidence Checkpoint (Sofrito Studio MER-001)

| Requirement | Acceptance Criteria | Implementation | Verification | Status |
| :--- | :--- | :--- | :--- | :--- |
| Financial Integrity | Ambiguous historical disputes are reconciled, not incorrectly attributed | `pivot-site/src/lib/billing.js`, `migrations/0026_dispute_reconciliation.sql` | `scripts/test-runtime.js` | Completed |
| Financial Integrity | Reconciliation/closure operations are atomic; duplicates/concurrent events handled | `pivot-site/src/lib/billing.js` | `scripts/test-runtime.js` (Adversarial tests) | Completed |
| CSP Correction | CSP adjustment is justified (actual blocker, not warning) | `public/_headers` | Reproducible intake journey | Completed |

## Independent local verification — 2026-12-19 (repository-scoped recovery session)

Environment: fresh clone; Node v26.15.0 (QA-evidence baseline was 24.22.3); Windows; in-memory SQLite fixtures; no production bindings, no secrets, no provider calls. Classification: **implemented + locally verified** — not independently graded at tip, not production-verified.

Commands (from `pivot-site/` after `npm ci --ignore-scripts --no-audit --no-fund`):

| Command | Result |
| :--- | :--- |
| `npm run check` | pass (eslint + node --check) |
| `node scripts/test-queue.js` | 24/24 assertions passed |
| `node scripts/test-payments.js` | 24/24 assertions passed |
| `node --test scripts/test-runtime.js` | 71/71 pass at 2c7e714; 77/77 pass, 0 skipped after integrating 0028 follow-up (06d40f3, 0c8aed9) |
| `node --test scripts/test-migration.js` | 6/6 migration scenarios passed |

Hash provenance: the qa-evidence independent verdicts (sof-final-qa.md) match this branch's `migrations/0025_dispute_closures.sql` (98097f8c…), `src/lib/outbox.js` (f1e1c311…), `src/worker.js` (c2e55c20…), and `src/lib/billing.js` as of c6f7a82 (170bc288…). Current-tip `billing.js`/`test-runtime.js` postdate that grading: the historical-reconciliation core (e2c7b14..2c7e714) and the integrated 0028 follow-up are locally verified here only. The 0028 commits were cherry-picked with provenance from `codex/mer-001-history-qa` (cc44a2d, e7e063f); combined MER-001 code is byte-identical to that branch.

Locally verified behaviors: payment-identity dispute resolution; terminal-closure finality (a late created never reopens a closed dispute); ledger dedupe by dispute movement key (created/won replays balance to $0, including a third event with a distinct event id); ambiguous legacy movements queued to `dispute_reconciliation` without touching legacy rows; intake outbox atomicity, retry recovery, and 409 conflicting receipts persisting zero jobs; server-side Turnstile enforcement (422); pre-cutover hold preservation and warning-inquiry separation (0028).

Notes for the owner:
- CSP header is `Content-Security-Policy-Report-Only`; the frame-src addition is correct for the quiz widget but cannot itself be a blocking "actual blocker" under a report-only policy.
- Commit-message/content mismatches: the `_headers` frame-src change actually landed in 911fd7b; 9b8e70e (message claims the CSP fix) adds the unrelated `post-scheduler/` directory; dedc553's message repeats the CSP claim. No runtime impact, but traceability is impaired and `post-scheduler/` is out of MER-001 scope (QA evidence: "Do not deploy the scheduler").
- Remaining reserved (non-code) gates: production D1 migration rehearsal 0021–0028 (triggers, rollback), pre-cutover dispute census, provider-isolated test pass, scheduler source equivalence, MER-008 real $997 journey, deployed KV limiter concurrent D1 enforcement.

# Requirement-to-Evidence Checkpoint (Mise Portal MER-024)

| Requirement | Acceptance Criteria | Implementation | Verification | Status |
| :--- | :--- | :--- | :--- | :--- |
| Staging Auth | Explicit opt-in flag AND verified staging identity required | `src/lib/envConsistency.js` | `tests/env-consistency.test.mjs` | Completed |
| Containment | Production/unauthorized environments fail closed | `src/routes/signup/+page.server.js` | `tests/paid-signup-containment.test.mjs` | Completed |
