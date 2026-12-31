-- A pre-cutover flag cannot identify an individual dispute. Keep an
-- independent hold until provider evidence reconciles its identity.
-- Stripe dispute IDs cannot collide with the reserved local prefix.
INSERT OR IGNORE INTO payment_disputes(payment_intent_id, dispute_id, status)
SELECT DISTINCT stripe_payment_intent_id, 'local:unresolved', 'open'
FROM leads WHERE (dispute_open=1 OR status='disputed')
AND stripe_payment_intent_id IS NOT NULL AND stripe_payment_intent_id <> '';

-- A tracked open row may describe a different dispute. Preserve every
-- pre-cutover flag even when a newer tracked dispute also exists.
-- Credit reads the flag, including on rows lacking a usable payment ID.
UPDATE leads SET dispute_open=1 WHERE status='disputed' AND dispute_open=0;

-- Also protect rolling upgrades where an old writer can still set a
-- lead-level flag. This fires before both a new open and a closure upsert.
CREATE TRIGGER IF NOT EXISTS preserve_unidentified_dispute
BEFORE INSERT ON payment_disputes
WHEN NEW.dispute_id <> 'local:unresolved'
AND EXISTS (SELECT 1 FROM leads WHERE stripe_payment_intent_id=NEW.payment_intent_id
            AND (dispute_open=1 OR status='disputed'))
AND NOT EXISTS (SELECT 1 FROM payment_disputes WHERE payment_intent_id=NEW.payment_intent_id
                AND status='open')
BEGIN
  INSERT INTO payment_disputes(payment_intent_id, dispute_id, status)
  VALUES (NEW.payment_intent_id, 'local:unresolved', 'open');
END;
