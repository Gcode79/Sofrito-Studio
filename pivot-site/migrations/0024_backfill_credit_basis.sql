-- 0024: backfill the 0023 credit basis for rows that predate it.
--
-- Migration 0023 added refunded_amount_cents / dispute_open with
-- DEFAULT 0 and no backfill. A lead whose refund or dispute landed
-- BEFORE 0023 therefore carries its outcome only in payment status:
-- status 'refunded' with refunded_amount_cents = 0 would read as
-- fully retained, and resolveSessionCreditCents would credit money
-- that already went back out. Reconcile from the rows' own recorded
-- states — the same states the pre-0023 handlers maintained:
--   status 'refunded' → the payment was returned in full (the only
--     transition that ever set it pre-0023 was a full refund, or a
--     dispute closed lost, which likewise returns the whole charge):
--     refunded_amount_cents = paid_amount_cents.
--   status 'disputed' → a dispute is open against the payment:
--     dispute_open = 1.
-- Both statements are no-ops on rows the post-0023 handlers already
-- maintain (a post-0023 full refund already has the basis set; the
-- MAX/flag forms keep them idempotent if this file ever re-runs).
-- Production census at filing (fix-phase record, verified): zero
-- paid session leads exist (projects = 0, no customer session
-- payments ever), so this backfill touches 0 production rows today;
-- it exists so the basis is correct for any row created between the
-- original handlers and the flip, on any environment.
UPDATE leads
SET refunded_amount_cents = MAX(COALESCE(refunded_amount_cents, 0), COALESCE(paid_amount_cents, 0))
WHERE status = 'refunded';
UPDATE leads
SET dispute_open = 1
WHERE status = 'disputed';
