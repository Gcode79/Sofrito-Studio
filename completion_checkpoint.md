# Requirement-to-Evidence Checkpoint (Sofrito Studio MER-001)

| Requirement | Acceptance Criteria | Implementation | Verification | Status |
| :--- | :--- | :--- | :--- | :--- |
| Financial Integrity | Ambiguous historical disputes are reconciled, not incorrectly attributed | `pivot-site/src/lib/billing.js`, `migrations/0026_dispute_reconciliation.sql` | `scripts/test-runtime.js` | In Progress |
| Financial Integrity | Reconciliation/closure operations are atomic; duplicates/concurrent events handled | `pivot-site/src/lib/billing.js` | `scripts/test-runtime.js` (Adversarial tests) | In Progress |
| CSP Correction | CSP adjustment is justified (actual blocker, not warning) | `public/_headers` | Reproducible intake journey | Pending |

# Requirement-to-Evidence Checkpoint (Mise Portal MER-024)

| Requirement | Acceptance Criteria | Implementation | Verification | Status |
| :--- | :--- | :--- | :--- | :--- |
| Staging Auth | Explicit opt-in flag AND verified staging identity required | `src/lib/envConsistency.js` | `tests/env-consistency.test.mjs` | Completed |
| Containment | Production/unauthorized environments fail closed | `src/routes/signup/+page.server.js` | `tests/paid-signup-containment.test.mjs` | Completed |
