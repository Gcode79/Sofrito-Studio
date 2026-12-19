-- Read-only pre-0025 screening. Aggregate output only.
-- A nonzero count requires investigation. Zero does not prove Stripe completeness.
SELECT
  (SELECT COUNT(*) FROM revenue WHERE source='stripe'
   AND (description LIKE 'dispute%' OR metadata LIKE '%charge.dispute.%')
   AND source_id NOT LIKE 'dispute:%') AS legacy_dispute_entries,
  (SELECT COUNT(*) FROM revenue WHERE source='stripe'
   AND (description LIKE '%refund%' OR metadata LIKE '%charge.refunded%')) AS refund_entries,
  (SELECT COUNT(*) FROM leads WHERE status IN ('disputed','refunded')) AS affected_lead_states,
  (SELECT COUNT(*) FROM (SELECT stripe_payment_intent_id FROM leads
     WHERE stripe_payment_intent_id IS NOT NULL AND stripe_payment_intent_id <> ''
     GROUP BY stripe_payment_intent_id HAVING COUNT(*) > 1)) AS shared_payment_ids;
