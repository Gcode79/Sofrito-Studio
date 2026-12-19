# Independent final local QA · MER-001 and MER-008

**Accept the tested fixes for fresh records. Hold production release.** This supersedes the earlier findings for the exact hashes below. No production access or external actions.

Node 24.22.3 in sof-next/pivot-site with SQLite, simulated queues and mocked verification. Run `node --test scripts/test-runtime.js` (46/46, zero skips, sof-final-results.log), `node scripts/test-payments.js` and `node scripts/test-queue.js` (24 assertions each).

| Component | Ruling |
|---|---|
| Money, credit, refunds and disputes | Local pass for tested cases. Same and distinct event IDs after a win preserve $400 credit and a balanced dispute ledger. Closure update failure rolls back and retry succeeds. Full, partial and reordered refunds pass. |
| Migrations 0021–0025 | Fresh SQLite pass. Historical upgrade gated below. Verify D1 trigger and rollback behavior separately. |
| Contact, Turnstile and limiter | Local pass for new verification, receipt recovery and sequential KV fallback. Verify provider settings and D1 concurrency. KV fallback remains non-atomic. |
| Contact outbox | Local pass. Same-key conflicting test receipt returns 409 without creating jobs. Second-job failure rolls back lead and jobs. Retry after batch failure returns 201 with both jobs. Verify actual delivery and CRM separately. Scope excludes atomicity of other intake endpoints. |
| Founding notes | Sequential reapplication passes. Concurrent CRM edits remain untested. |
| Scheduler | Historical fixture only. Verify studio-PC equivalence before release. |
| MER-008 | Simulated accounting passes. $400 session and $597 final invoice total $997. Repeated events and $100 refund yield $897 net and $300 retained credit. Manual session linkage and project insertion leave checkout, fulfillment and provider handoff unverified. |

## Historical reconciliation required

Run `node --test --test-name-pattern=extended scripts/test-runtime.js` in sof-finalprobe. See sof-finalprobe.log. With fresh data, repeating both opening and won notifications with different event IDs keeps two ledger entries and zero dispute net. To model the earlier schema, the second fixture substitutes event IDs for the movement keys and removes the closure in an in-memory database. A late opening reactivates the dispute and yields three rows with −$400 net. Replaying the win leaves four rows instead of two. Migration 0025 does not populate prior closures or convert old keys.

Before cutover verify an empty affected census or reconcile old event IDs to Stripe dispute IDs and movements, rebuild terminal facts and validate credit and ledger totals against provider history. Include partial refunds before 0023 and existing missing intake jobs. Rehearse migration and recovery, repeat provider tests in isolation and obtain owner authorization.

## SHA-256

```
98097f8c7de87baaa2f7bec55b19cfe0fc82e41966332e24641bf8f050d761ce  migrations/0025_dispute_closures.sql
170bc288c2ff29fdc3ae8335f420f38170f99479cffb143ad7e50849fb4d835d  src/lib/billing.js
f1e1c311a0a97ccabc02ce40b15b5ef6ffa63ef00c614c4da2511698fe6bee45  src/lib/outbox.js
c2e55c20511a27780c2113b522d609879f1f9a951368fea0b67bda85fd480099  src/worker.js
8bcbc6b1c2cadeb667eadd7c8a1bd8324f0ff6e2150eb9817233d9a18b15741c  scripts/test-runtime.js
0c27a4acab40a51aac4530363bf64cbcb45937202c80a70bab4bf5e7075c9c48  ../../sof-finalprobe/scripts/test-runtime.js
```
