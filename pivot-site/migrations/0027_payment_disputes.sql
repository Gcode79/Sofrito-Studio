-- 0027: current-payment dispute state, separate from the revenue ledger.
--
-- Historical revenue rows cannot prove which current payment a legacy
-- dispute belongs to, but an authoritative Stripe event carries the charge's
-- payment_intent and dispute id. Track each dispute against that payment so
-- an open dispute always suspends credit, a closure only releases the
-- payment when no other dispute is still open, and a late opening cannot
-- reopen a terminal dispute. The revenue ledger stays untouched: ambiguous
-- legacy movements are queued in dispute_reconciliation instead.
CREATE TABLE IF NOT EXISTS payment_disputes (
  payment_intent_id TEXT NOT NULL,
  dispute_id TEXT NOT NULL,
  status TEXT NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (payment_intent_id, dispute_id)
);

-- Backfill terminal facts from any already-recorded closures.
INSERT OR IGNORE INTO payment_disputes (payment_intent_id, dispute_id, status, amount_cents)
SELECT payment_intent_id, dispute_id, outcome, amount_cents FROM dispute_closures;

DROP TRIGGER IF EXISTS apply_dispute_closure;

CREATE TRIGGER apply_dispute_closure
AFTER INSERT ON dispute_closures
BEGIN
  INSERT INTO payment_disputes (payment_intent_id, dispute_id, status, amount_cents, updated_at)
  VALUES (NEW.payment_intent_id, NEW.dispute_id, NEW.outcome, NEW.amount_cents, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  ON CONFLICT(payment_intent_id, dispute_id) DO UPDATE SET
    status = excluded.status,
    amount_cents = excluded.amount_cents,
    updated_at = excluded.updated_at
  WHERE payment_disputes.status = 'open';

  UPDATE leads
  SET dispute_open = CASE WHEN EXISTS (
        SELECT 1 FROM payment_disputes
        WHERE payment_intent_id = NEW.payment_intent_id AND status = 'open'
      ) THEN 1 ELSE 0 END,
      status = CASE
        WHEN EXISTS (
          SELECT 1 FROM payment_disputes
          WHERE payment_intent_id = NEW.payment_intent_id AND status = 'open'
        ) THEN CASE WHEN status = 'paid' THEN 'disputed' ELSE status END
        WHEN NEW.outcome = 'won' AND status = 'disputed' THEN 'paid'
        WHEN NEW.outcome = 'warning_closed' AND status = 'disputed' THEN 'paid'
        WHEN NEW.outcome NOT IN ('won','warning_closed') AND status IN ('paid','disputed') THEN 'refunded'
        ELSE status END,
      refunded_amount_cents = CASE WHEN NEW.outcome = 'won' OR NEW.outcome = 'warning_closed' THEN refunded_amount_cents
        ELSE MIN(COALESCE(paid_amount_cents,0), COALESCE(refunded_amount_cents,0) + NEW.amount_cents) END
  WHERE stripe_payment_intent_id = NEW.payment_intent_id;
END;
