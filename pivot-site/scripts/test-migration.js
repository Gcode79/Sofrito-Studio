import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const migrationSql = readFileSync('./migrations/0027_payment_disputes.sql', 'utf8');
const migration25Sql = readFileSync('./migrations/0025_dispute_closures.sql', 'utf8');
const migration26Sql = readFileSync('./migrations/0026_dispute_reconciliation.sql', 'utf8');

function freshDb() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'new',
      paid_amount_cents INTEGER NOT NULL DEFAULT 0,
      refunded_amount_cents INTEGER NOT NULL DEFAULT 0,
      dispute_open INTEGER NOT NULL DEFAULT 0,
      stripe_payment_intent_id TEXT,
      paid_at TEXT
    );
    CREATE TABLE IF NOT EXISTS revenue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      source_id TEXT NOT NULL UNIQUE,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      paid INTEGER NOT NULL DEFAULT 0,
      occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      description TEXT NOT NULL DEFAULT '',
      metadata TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS dispute_reconciliation (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      event_type TEXT NOT NULL,
      dispute_id TEXT NOT NULL,
      payment_intent_id TEXT,
      charge_id TEXT,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'usd',
      outcome TEXT NOT NULL,
      candidate_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `);
  return db;
}

function apply(db, sql) { db.exec(sql); }

const results = [];

// --- Scenario 1: no closure on record -> no backfill, ledger untouched ---
{
  const db = freshDb();
  apply(db, migration25Sql);
  apply(db, migration26Sql);
  apply(db, migrationSql);
  db.exec(`
    INSERT INTO leads(id,status,paid_amount_cents,stripe_payment_intent_id,dispute_open)
      VALUES('open_lead','paid',40000,'pi_open',0);
    INSERT INTO revenue(source,source_id,amount_cents,paid,description)
      VALUES('stripe','legacy-rev-1',-40000,0,'dispute opened');
  `);
  assert.ok(db.prepare("select name from sqlite_master where type='table' and name='payment_disputes'").get(), 'payment_disputes table exists');
  assert.equal(db.prepare("select dispute_open from leads where id='open_lead'").get().dispute_open, 0, 'dispute_open stays 0 without closure');
  assert.equal(db.prepare('select count(*) n from payment_disputes').get().n, 0, 'no backfill without closures');
  assert.equal(db.prepare("select count(*) n from revenue where source_id='legacy-rev-1'").get().n, 1, 'legacy revenue row untouched');
  assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n, 0, 'no spurious reconciliation row');
  results.push('scenario1 no backfill without closure');
}

// --- Scenario 2: terminal won closure backfilled, credit released ---
{
  const db = freshDb();
  apply(db, migration25Sql);
  apply(db, migration26Sql);
  apply(db, migrationSql);
  db.exec(`
    INSERT INTO leads(id,status,paid_amount_cents,stripe_payment_intent_id,dispute_open)
      VALUES('closed_lead','disputed',40000,'pi_closed',1);
    INSERT INTO dispute_closures(payment_intent_id,dispute_id,outcome,amount_cents)
      VALUES('pi_closed','dp_closed','won',40000);
  `);
  const pd = { ...db.prepare("select status,amount_cents from payment_disputes where dispute_id='dp_closed'").get() };
  assert.deepEqual(pd, { status: 'won', amount_cents: 40000 }, 'closure backfilled into payment_disputes');
  assert.equal(db.prepare("select dispute_open from leads where id='closed_lead'").get().dispute_open, 0, 'credit released after won closure');
  assert.equal(db.prepare("select status from leads where id='closed_lead'").get().status, 'paid', 'won closure restores paid status');
  results.push('scenario2 terminal closure backfill');
}

// --- Scenario 3: terminal lost closure sets refunded status and records amount once ---
{
  const db = freshDb();
  apply(db, migration25Sql);
  apply(db, migration26Sql);
  apply(db, migrationSql);
  db.exec(`
    INSERT INTO leads(id,status,paid_amount_cents,refunded_amount_cents,stripe_payment_intent_id,dispute_open)
      VALUES('lost_lead','disputed',40000,0,'pi_lost',1);
    INSERT INTO dispute_closures(payment_intent_id,dispute_id,outcome,amount_cents)
      VALUES('pi_lost','dp_lost','lost',10000);
  `);
  assert.equal(db.prepare("select status from leads where id='lost_lead'").get().status, 'refunded', 'lost sets refunded');
  assert.equal(db.prepare("select refunded_amount_cents from leads where id='lost_lead'").get().refunded_amount_cents, 10000, 'refunded amount recorded once');
  results.push('scenario3 partial refund terminal');
}

// --- Scenario 4: duplicate closure does not double-count refund or duplicate row ---
{
  const db = freshDb();
  apply(db, migration25Sql);
  apply(db, migration26Sql);
  apply(db, migrationSql);
  db.exec(`
    INSERT INTO leads(id,status,paid_amount_cents,refunded_amount_cents,stripe_payment_intent_id,dispute_open)
      VALUES('dup_lead','disputed',40000,0,'pi_dup',1);
    INSERT INTO dispute_closures(payment_intent_id,dispute_id,outcome,amount_cents)
      VALUES('pi_dup','dp_dup','lost',10000);
    -- duplicate closure with same payment+dispute id: PK conflict, no-op
    INSERT OR IGNORE INTO dispute_closures(payment_intent_id,dispute_id,outcome,amount_cents)
      VALUES('pi_dup','dp_dup','lost',10000);
  `);
  assert.equal(db.prepare("select refunded_amount_cents from leads where id='dup_lead'").get().refunded_amount_cents, 10000, 'refunded once despite duplicate');
  assert.equal(db.prepare("select count(*) n from payment_disputes where dispute_id='dp_dup'").get().n, 1, 'single payment_disputes row');
  results.push('scenario4 duplicate closure no double count');
}

// --- Scenario 5: terminal backfill status is not reopened by trigger logic ---
{
  const db = freshDb();
  apply(db, migration25Sql);
  apply(db, migration26Sql);
  apply(db, migrationSql);
  db.exec(`
    INSERT INTO leads(id,status,paid_amount_cents,stripe_payment_intent_id,dispute_open)
      VALUES('term_lead','paid',40000,'pi_term',0);
    INSERT INTO dispute_closures(payment_intent_id,dispute_id,outcome,amount_cents)
      VALUES('pi_term','dp_term','won',40000);
  `);
  const pd = db.prepare("select status from payment_disputes where dispute_id='dp_term'").get();
  assert.equal(pd.status, 'won', 'backfilled terminal status is won');
  assert.equal(db.prepare("select dispute_open from leads where id='term_lead'").get().dispute_open, 0, 'no open dispute after terminal closure');
  results.push('scenario5 terminal backfill not open');
}

// --- Scenario 6: pre-existing unresolved open dispute does not release credit ---
{
  const db = freshDb();
  apply(db, migration25Sql);
  apply(db, migration26Sql);
  apply(db, migrationSql);
  db.exec(`
    INSERT INTO leads(id,status,paid_amount_cents,stripe_payment_intent_id,dispute_open)
      VALUES('open_lead','paid',40000,'pi_open',1);
    INSERT INTO payment_disputes(payment_intent_id,dispute_id,status,amount_cents)
      VALUES('pi_open','dp_open','open',40000);
    INSERT INTO dispute_closures(payment_intent_id,dispute_id,outcome,amount_cents)
      VALUES('pi_open','dp_closed_other','won',40000);
  `);
  // dp_open is still 'open' -> credit must remain restricted
  assert.equal(db.prepare("select dispute_open from leads where id='open_lead'").get().dispute_open, 1, 'credit remains restricted while another dispute is open');
  assert.equal(db.prepare("select status from leads where id='open_lead'").get().status, 'disputed', 'lead remains disputed');
  results.push('scenario6 unresolved open dispute protects credit');
}

console.log(`migration 0027: ${results.length} scenarios passed:`);
for (const r of results) console.log('  ✔', r);
assert.equal(results.length, 6);
