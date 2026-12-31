-- An opening notification can arrive after its close, even with a new event ID.
-- Persist finality on the dispute and payment, independently of the lead row.
CREATE TABLE IF NOT EXISTS dispute_closures (
  payment_intent_id TEXT NOT NULL,
  dispute_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  PRIMARY KEY (payment_intent_id, dispute_id)
);

-- A duplicate closure does not fire this trigger. The credit, flag and
-- terminal fact commit together, even if the worker loses the response.
CREATE TRIGGER IF NOT EXISTS apply_dispute_closure
AFTER INSERT ON dispute_closures
BEGIN
  UPDATE leads
  SET dispute_open = 0,
      status = CASE
        WHEN NEW.outcome = 'won' AND status = 'disputed' THEN 'paid'
        WHEN NEW.outcome <> 'won' AND status IN ('paid','disputed') THEN 'refunded'
        ELSE status END,
      refunded_amount_cents = CASE WHEN NEW.outcome = 'won' THEN refunded_amount_cents
        ELSE MIN(COALESCE(paid_amount_cents,0), COALESCE(refunded_amount_cents,0) + NEW.amount_cents) END
  WHERE stripe_payment_intent_id = NEW.payment_intent_id;
END;
