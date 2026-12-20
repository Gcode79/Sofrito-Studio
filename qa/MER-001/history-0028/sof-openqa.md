# MER-001 independent review of OpenCode

**Hold release.** Fetched origin codex/mer-001-historical-reconciliation from Sofrito-Studio. FETCH_HEAD and isolated detached sof-openqa matched 2c7e714af2eaa01b08b10677cf016ec57e6d4897. Used local dependencies with identical package-lock.json and Node 24.22.3. No production bindings or external provider actions.

In sof-openqa/pivot-site, node --test scripts/test-runtime.js passed 71/71 with zero skipped including the tracked scheduler. node scripts/test-migration.js passed all six SQLite 0027 scenarios. This does not establish deployed scheduler equivalence or Cloudflare D1 behavior.

## Two failing independent cases

In sof-oprobe (separate copy) run node --test --test-name-pattern=independent scripts/test-runtime.js. The two added tests are at the end of the file.

1. **Warning inquiry misstates revenue.** Send warning_needs_response then warning_closed for the same synthetic $400 dispute. Revenue delta is −$400 instead of zero. src/lib/billing.js:799–844 debits every created event but credits only won. Separate inquiries from actual fund movements and test escalation and warning closure.
2. **Unidentified historical hold can disappear.** Model a historical disputed lead with dispute_open=1 and no payment_disputes records, corresponding to an unresolved dispute A. Close another dispute B on the same payment as won. Available credit becomes $400 instead of $0. Migration 0027 imports only closures. Its trigger replaces the flag based solely on tracked open rows. Reconcile and seed historical open identities or preserve an unresolved hold until independently verified. Test mixed pre/post-cutover disputes.

## Comparison and gates

sof-history uses src/lib/disputeHistory.js to detect legacy dispute entries globally. The remote changes billing.js and email.js, adds 0026 and 0027 and separates current credit state from historical revenue. It queues ambiguous same-amount, same-direction ledger candidates without assigning old rows to a guessed dispute. The count is capped at 50. The queue does not resolve historical balances. Reconcile prior openings, closures, partial losses and credits against authoritative records, check for existing double postings and missing movements, and rehearse D1 recovery before owner release review.

## Raw log SHA-256

f3372214ff293a13fbc85485149c7140877fa97fa28222669043a3693bcf01b9  sof-openqa-migration.log
56e72002d9bf66a88c8e3a5e62edd1c03ceeb6bd47d3f9df3560a3d07326636b  sof-openqa-probes.log
5560a2a88cfeff4201cd476250c1c726ebb9e501a698b56020a84011580f1d02  sof-openqa-runtime.log
