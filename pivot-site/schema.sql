-- ============================================================
-- Sofrito Studio — D1 schema snapshot (GENERATED FILE — do not edit)
--
-- Source of truth: migrations/ applied in order. This file mirrors
-- the final state after 27 migrations (0001_initial.sql … 0028_unresolved_disputes.sql).
-- Regenerate after any migration change:
--   node scripts/gen-schema-snapshot.mjs
-- ============================================================

-- ---- tables --------------------------------------------------

CREATE TABLE leads (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  name           TEXT NOT NULL,
  email          TEXT NOT NULL,
  phone          TEXT,
  business_name  TEXT,
  business_type  TEXT,
  package_interest TEXT,
  budget         TEXT,
  message        TEXT,
  channel        TEXT DEFAULT 'contact_form',
  score          INTEGER DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'new',
  notes          TEXT,
  source         TEXT DEFAULT 'organic',
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
, stage TEXT, timeline TEXT, city TEXT, decision TEXT, variant            TEXT, outreach_status    TEXT DEFAULT 'not_started', first_contacted_at TEXT, last_contacted_at  TEXT, last_replied_at    TEXT, opens_count        INTEGER NOT NULL DEFAULT 0, replies_count      INTEGER NOT NULL DEFAULT 0, meetings_booked    INTEGER NOT NULL DEFAULT 0, last_activity_at   TEXT, unsubscribed_at    TEXT, lead_source_detail TEXT, hosting_addon INTEGER NOT NULL DEFAULT 0, stripe_session_id TEXT, checkout_started_at INTEGER, paid_at INTEGER, nudge_sent_at INTEGER, checkout_url TEXT, submit_key TEXT, paid_amount_cents INTEGER, ref_code TEXT, stripe_payment_intent_id TEXT, refunded_amount_cents INTEGER NOT NULL DEFAULT 0, dispute_open INTEGER NOT NULL DEFAULT 0);

CREATE TABLE projects (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  lead_id        TEXT REFERENCES leads(id),
  name           TEXT NOT NULL,
  package_name   TEXT,
  price_cents    INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'discovery',
  started_at     TEXT,
  completed_at   TEXT,
  notes          TEXT,
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE revenue (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  occurred_at    TEXT NOT NULL,
  source         TEXT NOT NULL,
  source_id      TEXT NOT NULL,
  project_id     TEXT REFERENCES projects(id),
  amount_cents   INTEGER NOT NULL,
  currency       TEXT NOT NULL DEFAULT 'usd',
  description    TEXT,
  metadata       TEXT,
  paid           INTEGER DEFAULT 1
);

CREATE TABLE emails_sent (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  to_email       TEXT NOT NULL,
  template       TEXT NOT NULL,
  subject        TEXT,
  status         TEXT DEFAULT 'queued',
  provider_id    TEXT,
  metadata       TEXT
);

CREATE TABLE events (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  event_name     TEXT NOT NULL,
  session        TEXT,
  page_url       TEXT,
  properties     TEXT
);

CREATE TABLE content_calendar (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  scheduled_for  TEXT NOT NULL,
  channel        TEXT NOT NULL,
  type           TEXT NOT NULL,
  topic          TEXT,
  status         TEXT DEFAULT 'draft',
  content_path   TEXT,
  copy_en        TEXT,
  copy_es        TEXT,
  posted_at      TEXT
);

CREATE TABLE newsletter_subscribers (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  email          TEXT NOT NULL UNIQUE,
  status         TEXT DEFAULT 'subscribed',
  source         TEXT DEFAULT 'site'
);

CREATE TABLE calendly_bookings (
  id                TEXT PRIMARY KEY,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  booking_uuid      TEXT NOT NULL UNIQUE,
  invitee_email     TEXT NOT NULL,
  invitee_name      TEXT,
  scheduled_for     TEXT,
  timezone          TEXT,
  event_name        TEXT,
  answers           TEXT,
  lead_id           TEXT REFERENCES leads(id),
  stripe_invoice_id TEXT,
  status            TEXT NOT NULL DEFAULT 'active',
  updated_at        TEXT,
  cancelled_at      TEXT
, reschedule_url TEXT, cancel_url TEXT);

CREATE TABLE scraped_leads (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  crawled_at     TEXT NOT NULL,
  source         TEXT NOT NULL,                 -- open_business, food_truck_registry, calendly_partner, gmb, yelp, other
  external_id    TEXT NOT NULL,                 -- id in the source system
  external_url   TEXT,                          -- canonical listing URL (never stored as a hint field)
  business_name  TEXT NOT NULL,
  address        TEXT,
  city           TEXT,
  region         TEXT,
  postal_code    TEXT,
  country        TEXT DEFAULT 'us',
  lat            REAL,
  lng            REAL,
  phone          TEXT,
  email          TEXT,
  website        TEXT,
  category       TEXT,                          -- raw category/NAICS-ish tag from source
  license_type   TEXT,                          -- e.g. 'food_truck', 'caterer', 'tasting_menu'
  license_number TEXT,
  description    TEXT,
  rating         REAL,
  review_count   INTEGER,
  employees      INTEGER,                       -- proxy for scale (0 = unknown)
  metadata       TEXT,                          -- JSON blob of source-specific extras
  status         TEXT NOT NULL DEFAULT 'raw',   -- raw|qualified|merged|rejected
  score          REAL DEFAULT 0,                -- lead_score from KV formula (0..1)
  qualified_at   TEXT,
  merged_lead_id TEXT,                          -- set when promoted into leads
  source_hash    TEXT NOT NULL                  -- dedupe: sha256(crawled_at,source,external_id)
);

CREATE TABLE outreach_events (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  lead_id        TEXT NOT NULL REFERENCES leads(id),
  kind           TEXT NOT NULL,                 -- email_sent|email_opened|email_replied|meeting_booked|meeting_no_show|unsubscribed|custom
  external_id    TEXT,                          -- resend id / calendly booking_uuid / stripe id
  occurred_at    TEXT NOT NULL,
  variant        TEXT,                          -- which A/B variant produced this event
  metadata       TEXT,                          -- JSON (template name, subject-render hints, etc.)
  status         TEXT NOT NULL DEFAULT 'recorded'
);

CREATE TABLE ab_tests (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  name           TEXT NOT NULL,
  description    TEXT,
  entity         TEXT NOT NULL,                 -- 'lead' (outreach) | 'page' (landing/copy)
  status         TEXT NOT NULL DEFAULT 'running', -- draft|running|paused|complete
  start_at       TEXT NOT NULL,
  end_at         TEXT,
  primary_metric TEXT NOT NULL DEFAULT 'reply_rate', -- reply_rate|book_rate|click_rate|page_view_rate
  winner_variant TEXT,                          -- set when promoted
  promoted_at    TEXT,
  created_by     TEXT
);

CREATE TABLE ab_variants (
  id             TEXT PRIMARY KEY,
  test_id        TEXT NOT NULL REFERENCES ab_tests(id),
  label          TEXT NOT NULL,                 -- 'control', 'variant_a', 'variant_b'…
  weight         REAL NOT NULL DEFAULT 0.5,     -- split proportion (all weights sum to 1)
  config         TEXT,                          -- JSON: copy template, subject template, page route, etc.
  is_control     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE ab_assignments (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  test_id        TEXT NOT NULL REFERENCES ab_tests(id),
  subject_id     TEXT NOT NULL,                 -- lead id (entity='lead') or visit/session (entity='page')
  variant_id     TEXT NOT NULL REFERENCES ab_variants(id),
  period         TEXT NOT NULL,                 -- strftime bucket e.g. '2026-09-05' — cron rolls buckets
  assignment_type TEXT NOT NULL DEFAULT 'deterministic', -- deterministic|random_roll
  UNIQUE (test_id, subject_id, period, variant_id)
);

CREATE TABLE ab_test_events (
  id             TEXT PRIMARY KEY,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  test_id        TEXT NOT NULL REFERENCES ab_tests(id),
  assignment_id  TEXT REFERENCES ab_assignments(id),
  subject_id     TEXT NOT NULL,
  event_type     TEXT NOT NULL,                 -- exposure|conversion (primary_metric fired)
  metric_value   REAL,                          -- 1.0 for binary conversions (or ms for page_view elapsed)
  occurred_at    TEXT NOT NULL,
  metadata       TEXT
);

CREATE TABLE email_log (
  id          TEXT PRIMARY KEY,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  lead_id     TEXT NOT NULL,
  type        TEXT NOT NULL,
  status      TEXT DEFAULT 'queued',
  provider_id TEXT,
  error       TEXT
);

CREATE TABLE "invoices" (
  id                  TEXT PRIMARY KEY,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  project_id          TEXT NOT NULL REFERENCES projects(id),
  milestone           TEXT NOT NULL CHECK (milestone IN ('session','final')),
  amount_cents        INTEGER NOT NULL,
  currency            TEXT NOT NULL DEFAULT 'usd',
  stripe_invoice_id   TEXT,
  status              TEXT NOT NULL DEFAULT 'pending',
  sent_at             TEXT,
  paid_at             TEXT,
  approval_confirmed_at TEXT,
  files_delivered_at  TEXT,
  notes               TEXT
, protocol_version TEXT);

CREATE TABLE affiliates (
  id              TEXT PRIMARY KEY,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  code            TEXT NOT NULL,              -- referral code, e.g. MARIA-7X2Q
  name            TEXT NOT NULL,
  email           TEXT NOT NULL,
  payout_method   TEXT NOT NULL,              -- cashapp|venmo|zelle|bank|other
  payout_details  TEXT,                       -- handle / email / last4 — partner-supplied
  status          TEXT NOT NULL DEFAULT 'active'  -- active|paused
);

CREATE TABLE affiliate_clicks (
  id            TEXT PRIMARY KEY,
  clicked_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  affiliate_id  TEXT NOT NULL REFERENCES affiliates(id),
  landing_page  TEXT
);

CREATE TABLE affiliate_attributions (
  id               TEXT PRIMARY KEY,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  affiliate_id     TEXT NOT NULL REFERENCES affiliates(id),
  lead_id          TEXT NOT NULL REFERENCES leads(id),
  event_type       TEXT NOT NULL DEFAULT 'first_payment',  -- first_payment
  amount_cents     INTEGER NOT NULL,         -- what the customer paid
  commission_cents INTEGER NOT NULL,         -- flat $100 = 10000
  status           TEXT NOT NULL DEFAULT 'pending',  -- pending|paid
  paid_at          TEXT
);

CREATE TABLE email_outbox (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  payload TEXT NOT NULL,
  dispatched_at TEXT
);

CREATE TABLE stripe_payments (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL,
  paid_at INTEGER NOT NULL
);

CREATE TABLE rate_limit_counters (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE TABLE dispute_closures (
  payment_intent_id TEXT NOT NULL,
  dispute_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  PRIMARY KEY (payment_intent_id, dispute_id)
);

CREATE TABLE dispute_reconciliation (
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

CREATE TABLE payment_disputes (
  payment_intent_id TEXT NOT NULL,
  dispute_id TEXT NOT NULL,
  status TEXT NOT NULL,
  amount_cents INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (payment_intent_id, dispute_id)
);

-- ---- views --------------------------------------------------

CREATE VIEW v_top_content AS
SELECT page_url, COUNT(*) AS views
FROM events
WHERE event_name = 'page_view' AND created_at >= date('now','-7 days')
GROUP BY page_url
ORDER BY views DESC
LIMIT 5;

CREATE VIEW v_pipeline AS
SELECT
  'leads' AS kind,
  (SELECT COUNT(*) FROM leads WHERE status IN ('new','contacted','qualified')) AS open_leads,
  (SELECT COUNT(*) FROM projects WHERE status IN ('discovery','onboarding','active','review')) AS active_projects,
  (SELECT COALESCE(SUM(amount_cents),0)/100.0 FROM revenue
     WHERE occurred_at >= date('now','start of month')) AS revenue_mtd_dollars,
  (SELECT COALESCE(SUM(amount_cents),0)/100.0 FROM revenue
     WHERE occurred_at >= date('now','-30 days')) AS revenue_30d_dollars;

CREATE VIEW v_ab_results AS
SELECT
  t.id            AS test_id,
  t.name          AS test_name,
  t.primary_metric,
  v.id            AS variant_id,
  v.label         AS variant_label,
  v.is_control,
  COUNT(DISTINCT a.id)                                        AS assigned,
  COUNT(DISTINCT e.id) FILTER (WHERE e.event_type='exposure') AS exposures,
  COUNT(DISTINCT e.id) FILTER (WHERE e.event_type='conversion') AS conversions,
  ROUND(
    CASE WHEN COUNT(DISTINCT e.id) FILTER (WHERE e.event_type='exposure') = 0
         THEN 0
         ELSE 100.0 * COUNT(DISTINCT e.id) FILTER (WHERE e.event_type='conversion')
              / COUNT(DISTINCT e.id) FILTER (WHERE e.event_type='exposure')
    END, 2
  ) AS conversion_rate_pct
FROM ab_tests t
JOIN ab_variants v ON v.test_id = t.id
LEFT JOIN ab_assignments a ON a.variant_id = v.id
LEFT JOIN ab_test_events e ON e.assignment_id = a.id
WHERE t.status = 'running'
GROUP BY t.id, v.id;

CREATE VIEW v_outreach_funnel AS
SELECT
  COUNT(*)                                                          AS scraped_total,
  COUNT(*) FILTER (WHERE status='raw')                              AS scraped_raw,
  COUNT(*) FILTER (WHERE status IN ('qualified','merged'))          AS scraped_qualified,
  (SELECT COUNT(*) FROM leads WHERE outreach_status != 'not_started') AS leads_in_outreach,
  (SELECT COUNT(*) FROM leads WHERE opens_count > 0)                AS leads_opened,
  (SELECT COUNT(*) FROM leads WHERE replies_count > 0)              AS leads_replied,
  (SELECT COUNT(*) FROM leads WHERE meetings_booked > 0)            AS leads_booked
FROM scraped_leads;

CREATE VIEW v_invoice_status AS
SELECT
  p.id                AS project_id,
  p.name              AS client_name,
  p.package_name      AS package,
  p.price_cents       AS project_value_cents,
  i.milestone,
  i.amount_cents,
  i.status,
  i.sent_at,
  i.paid_at,
  CASE
    WHEN i.paid_at IS NOT NULL THEN 'paid'
    WHEN i.sent_at IS NOT NULL AND julianday('now') - julianday(i.sent_at) > 7 THEN 'overdue'
    WHEN i.sent_at IS NOT NULL THEN 'sent'
    ELSE 'pending'
  END                 AS computed_status,
  i.approval_confirmed_at,
  i.files_delivered_at
FROM invoices i
JOIN projects p ON i.project_id = p.id
ORDER BY i.created_at DESC;

CREATE VIEW v_monthly_revenue AS
SELECT
  strftime('%Y-%m', occurred_at) AS month,
  source,
  COUNT(*) AS transaction_count,
  SUM(amount_cents)/100.0 AS dollars,
  COALESCE(SUM(CASE WHEN metadata IS NOT NULL THEN 1 ELSE 0 END),0) AS with_meta,
  COALESCE(SUM(CASE WHEN amount_cents > 0 THEN amount_cents ELSE 0 END),0)/100.0 AS gross_dollars,
  COALESCE(SUM(CASE WHEN amount_cents < 0 THEN amount_cents ELSE 0 END),0)/100.0 AS contra_dollars
FROM revenue
GROUP BY month, source
ORDER BY month DESC;

-- ---- indexs --------------------------------------------------

CREATE INDEX idx_leads_status   ON leads(status);

CREATE INDEX idx_leads_created  ON leads(created_at);

CREATE INDEX idx_leads_email    ON leads(email);

CREATE INDEX idx_projects_status ON projects(status);

CREATE INDEX idx_projects_lead   ON projects(lead_id);

CREATE UNIQUE INDEX idx_revenue_source ON revenue(source, source_id);

CREATE INDEX idx_revenue_occurred ON revenue(occurred_at);

CREATE INDEX idx_emails_sent_to ON emails_sent(to_email, created_at);

CREATE INDEX idx_events_name ON events(event_name, created_at);

CREATE INDEX idx_content_calendar_sched ON content_calendar(scheduled_for);

CREATE INDEX idx_calendly_bookings_email ON calendly_bookings(invitee_email);

CREATE INDEX idx_calendly_bookings_status ON calendly_bookings(status);

CREATE UNIQUE INDEX idx_scraped_dedupe
  ON scraped_leads(source, external_id);

CREATE INDEX idx_scraped_status   ON scraped_leads(status, score DESC);

CREATE INDEX idx_scraped_crawled  ON scraped_leads(crawled_at);

CREATE INDEX idx_scraped_name     ON scraped_leads(business_name);

CREATE INDEX idx_leads_outreach        ON leads(outreach_status, last_activity_at);

CREATE INDEX idx_leads_variant         ON leads(variant);

CREATE UNIQUE INDEX idx_outreach_unique
  ON outreach_events(lead_id, kind, external_id);

CREATE INDEX idx_outreach_lead_time
  ON outreach_events(lead_id, occurred_at DESC);

CREATE INDEX idx_abvariants_test ON ab_variants(test_id, is_control);

CREATE INDEX idx_abassign_test_period
  ON ab_assignments(test_id, period);

CREATE INDEX idx_abassign_subject
  ON ab_assignments(subject_id);

CREATE INDEX idx_abevents_test_occurred
  ON ab_test_events(test_id, event_type, occurred_at);

CREATE INDEX idx_leads_stripe_session ON leads(stripe_session_id);

CREATE INDEX idx_leads_paid_at ON leads(paid_at);

CREATE INDEX idx_leads_nudge_sent ON leads(nudge_sent_at);

CREATE INDEX idx_leads_checkout_url ON leads(checkout_url);

CREATE INDEX idx_email_log_lead ON email_log(lead_id);

CREATE INDEX idx_email_log_type_status ON email_log(type, status);

CREATE INDEX idx_invoices_project ON invoices(project_id);

CREATE INDEX idx_invoices_status ON invoices(status);

CREATE UNIQUE INDEX idx_invoices_milestone ON invoices(project_id, milestone);

CREATE INDEX idx_emails_sent_dedup_lead
ON emails_sent (
  template,
  status,
  json_extract(metadata, '$.lead_id')
);

CREATE INDEX idx_emails_sent_dedup_event
ON emails_sent (
  template,
  status,
  json_extract(metadata, '$.event_id')
);

CREATE UNIQUE INDEX idx_leads_submit_key ON leads(submit_key);

CREATE UNIQUE INDEX idx_affiliates_code  ON affiliates(code);

CREATE UNIQUE INDEX idx_affiliates_email ON affiliates(email);

CREATE INDEX idx_affiliate_clicks_affiliate ON affiliate_clicks(affiliate_id);

CREATE UNIQUE INDEX idx_affiliate_attributions_lead ON affiliate_attributions(lead_id);

CREATE INDEX idx_affiliate_attributions_status ON affiliate_attributions(affiliate_id, status);

CREATE INDEX idx_leads_ref_code ON leads(ref_code);

CREATE INDEX idx_leads_payment_intent ON leads(stripe_payment_intent_id);

CREATE INDEX idx_email_outbox_pending ON email_outbox(dispatched_at, created_at);

CREATE INDEX idx_dispute_reconciliation_dispute
  ON dispute_reconciliation(dispute_id, outcome);

-- ---- triggers --------------------------------------------------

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

CREATE TRIGGER preserve_unidentified_dispute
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
