# Independent review of MER-001 and MER-008

**Hold release.** Node 24.22.3, synthetic local bindings only. Both evidence manifests verified with sha256sum -c SHA256SUMS. Reconstructed sof-replay/pivot-site src and migrations match sof-review/pivot-site. Under sof-review/pivot-site, node --test scripts/test-runtime.js passed 40/40 including journey and historical scheduler. The isolated copy passed node scripts/test-payments.js and node scripts/test-queue.js with 24 assertions each.

## Two reproduced failures

From work/sof-probe run `node --test --test-name-pattern='late created|outbox write failure' scripts/test-runtime.js`. Probe source starts at line 1046. Both assertions fail in work/sof-probe.log.

1. **Dispute credit fails.** With a $400 current payment, deliver dispute created A, closed won B, replay A. All return 200. Lead returns to disputed with dispute_open = 1 and $0 credit instead of $400. src/lib/billing.js:705–755 applies status and flag despite ledger deduplication. Persist terminal state per dispute, bind status changes to the current payment and test reordered and repeated events including lost and won.
2. **Intake outbox fails.** Fail DB.batch on standalone submission, restore it and resend the same key. First response 500, retry 200, zero of two email_outbox rows. src/worker.js:641–651,688–712 commits lead separately and returns an existing receipt without repair. src/lib/outbox.js:33–68 can recover queue failure only after persistence. Atomically persist lead and jobs or idempotently repair missing jobs on retry. Check CRM recovery separately.

## Other checks

- **Money and refunds pass tested cases.** Invoice resume, duplicate events, identity isolation, full and partial refunds and reordered cumulative refunds passed. Dispute failure above prevents overall credit approval.
- **Migrations pass locally with limits.** 0021 includes contra rows, 0022 creates counters, 0023 adds basis fields and 0024 restores refunded and disputed states. A previously partial refund still marked paid cannot be inferred from status. Reconcile historical payments and rehearse D1 migration and recovery before release.
- **Contact and Turnstile pass locally.** Mocked verification, replay and duplicate tests passed. Limiter qualified pass for atomic SQL and sequential KV fallback only. Verify deployed configuration and concurrent D1 enforcement. KV fallback is non-atomic (worker.js:604–629).
- **Founding notes pass sequential reapplication.** worker.js:451–468 reads then replaces notes. Concurrent CRM edits remain untested.
- **Scheduler passes historical fixture only.** Confirm studio-PC source equivalence before any release.
- **MER-008 passes simulated accounting only.** qa/MER-001/journey.mjs manually links session and inserts project. $400 plus $597 reconciles to $997, $100 refund leaves $897 net and $300 credit. Actual checkout linkage, provider invoice, email delivery and fulfillment remain unverified. Repeat after fixes with isolated provider test bindings, independent review and owner release authorization.
