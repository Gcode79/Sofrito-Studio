# MER-001 and MER-008 independent regrade of 0025

**Both original reproductions pass. Hold broader acceptance.** Compared against sof-review. Local Node 24.22.3 with SQLite and synthetic inputs. In sof-next/pivot-site run node --test scripts/test-runtime.js (42/42 including the simulated $997 journey and historical scheduler), node scripts/test-payments.js and node scripts/test-queue.js (24 assertions each). Original won dispute replay now retains $400, paid, flag 0. Failed batch followed by retry now returns 500 then 201 with two durable jobs.

In sof-reprobe run `node --test --test-name-pattern=additional scripts/test-runtime.js`. See sof-reprobe.log and scripts/test-runtime.js lines 1061 onward. Two passes and two failures.

- **Pass.** Aborting the second email insert rolls back both the first job and the lead. Aborting the lead update in the closure trigger rolls back the closure record. Same-event retry restores $400 and reconciles the ledger.
- **New contact regression.** Pause real quiz submission before batch. Commit test-mode submission with same key, then resume real request. Response 409, but two jobs persist when zero should exist. src/worker.js:688–734 checks the insert result after src/lib/outbox.js:33–52 has committed both jobs. Ensure jobs can only persist for the winning real lead insert and rerun conflicting and identical concurrent submissions.
- **Residual money defect.** One dispute, created event A, closed won B, then equivalent created C with a different event ID. Credit is correct but dispute entries sum to −$400 instead of $0. src/lib/billing.js:705–740 posts by event ID before the new guard. Reconcile on dispute identity and movement, preserving existing event history. Verify duplicate open and won events independently.

0025 does not backfill prior terminal disputes. Verify historical state and D1 trigger behavior before release. The previous provider, scheduler source and approval gates still apply. No remote actions.

## SHA-256 of candidate files

```
98097f8c7de87baaa2f7bec55b19cfe0fc82e41966332e24641bf8f050d761ce  migrations/0025_dispute_closures.sql
26a2458c98dc9a19a86ed6600190d1570a820c55de364840c3234bb543f4be56  src/lib/billing.js
fa8dac0dbddcf9911426c7131c657f3b520622e1d1ac18c033b570af76c2e2d8  src/lib/outbox.js
c2e55c20511a27780c2113b522d609879f1f9a951368fea0b67bda85fd480099  src/worker.js
77cefee9b29c6b29d471a1a7be6126dc4b924de70189eb076c40b92308a11e44  scripts/test-runtime.js
8bcbc6b1c2cadeb667eadd7c8a1bd8324f0ff6e2150eb9817233d9a18b15741c  ../../sof-reprobe/scripts/test-runtime.js
```
