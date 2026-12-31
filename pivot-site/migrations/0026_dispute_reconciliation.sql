-- 0026: ambiguous historical dispute movements are queued for reconciliation.
-- Pre-0025 dispute ledger rows were keyed by Stripe EVENT id and stored no
-- charge/payment/dispute identity (revenue had no session_id column and
-- metadata held only event_type). A new event carrying only its own dispute id
-- cannot be proven to match one of those rows, so the handler must not rename
-- or claim them by amount and direction. Keep the event's facts here for
-- founder/Stripe reconciliation instead of writing an unverified movement key.
CREATE TABLE IF NOT EXISTS dispute_reconciliation (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  dispute_id TEXT NOT NULL,
  payment_intent_id TEXT NOT NULL DEFAULT '',
  charge_id TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  outcome TEXT NOT NULL,
  candidate_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_dispute_reconciliation_dispute
  ON dispute_reconciliation(dispute_id, outcome);
