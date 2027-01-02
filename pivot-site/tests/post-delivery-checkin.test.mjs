// Post-delivery check-in (MER-019): timing, eligibility, send-once, fail-soft.
// Hermetic: in-memory SQLite with the real migrations; the send path is real
// (enqueueEmail writes emails_sent) and the queue is a recorder.
//
// Run from pivot-site/:
//   node --import ./tests/html-loader.mjs --test tests/post-delivery-checkin.test.mjs
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runPostDeliveryAutomations } from '../src/lib/automations.js';

// Hawaii wall clock (UTC-10, no DST). 2027-01-08 is a Friday; 2027-01-15 a Friday.
const hst = (s) => Date.parse(`${s}:00-10:00`);
const iso = (ms) => new Date(ms).toISOString();

function d1(db) {
  return {
    // D1 batch: the tracking insert in enqueueEmail goes through here.
    async batch(stmts) {
      const out = [];
      for (const st of stmts) out.push(await st.run());
      return out;
    },
    prepare(sql) {
      const st = db.prepare(sql);
      let args = [];
      const stmt = {
        bind(...a) { args = a; return stmt; },
        async all() { return { results: st.all(...args) }; },
        async first() { return st.get(...args) ?? null; },
        async run() { return st.run(...args); },
      };
      return stmt;
    },
  };
}

function makeEnv({ queueFailsFor = null } = {}) {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8'));
  }
  const sent = [];
  const env = {
    DB: d1(db),
    SITE_URL: 'https://sofritostudio.com',
    EMAIL_QUEUE: {
      send: async (job) => {
        if (queueFailsFor && job.to === queueFailsFor) throw new Error('queue down');
        sent.push(job);
      },
    },
  };
  return { env, db, sent };
}

// Seed one lead -> project -> final invoice. `delivered` is an ISO string or null.
function seed(db, { id, name = 'Maria Delgado', email = `${id}@bakery.test`, status = 'paid', milestone = 'final', delivered }) {
  db.prepare(`INSERT OR IGNORE INTO leads (id, created_at, name, email, status, source) VALUES (?, ?, ?, ?, 'won', 'test')`)
    .run(id, '2026-12-01T00:00:00.000Z', name, email);
  db.prepare(`INSERT INTO projects (id, lead_id, name, price_cents, status) VALUES (?, ?, ?, 99700, 'delivered')`)
    .run(`p-${id}`, id, `${name}'s Bakery site`);
  db.prepare(`INSERT INTO invoices (id, project_id, milestone, amount_cents, status, files_delivered_at) VALUES (?, ?, ?, 69700, ?, ?)`)
    .run(`i-${id}`, `p-${id}`, milestone, status, delivered ?? null);
}

const NOW = hst('2027-01-16T10:00');

test('delivered 8 days ago, final paid: one check-in is queued', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L1', delivered: iso(hst('2027-01-08T10:00')) });
  const r = await runPostDeliveryAutomations(env, NOW);
  assert.equal(r.queued, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].template, 'post-delivery-checkin.html');
  assert.equal(sent[0].to, 'L1@bakery.test');
  assert.equal(sent[0].data.lead.name, 'Maria Delgado');
  assert.equal(sent[0].data.project.name, "Maria Delgado's Bakery site");
});

test('boundary: delivered Fri 10:00, run Fri 09:00 (6d23h) is not yet due', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L2', delivered: iso(hst('2027-01-08T10:00')) });
  const r = await runPostDeliveryAutomations(env, hst('2027-01-15T09:00'));
  assert.equal(r.queued, 0);
  assert.equal(sent.length, 0);
});

test('boundary: delivered Fri 10:00, run Fri 11:00 the next week (7d+1h) is due', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L3', delivered: iso(hst('2027-01-08T10:00')) });
  const r = await runPostDeliveryAutomations(env, hst('2027-01-15T11:00'));
  assert.equal(r.queued, 1);
  assert.equal(sent.length, 1);
});

test('weekend delivery counts calendar days: Sat 10:00 is due the Sat a week later, not Monday', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L4', delivered: iso(hst('2027-01-09T10:00')) }); // Saturday
  assert.equal((await runPostDeliveryAutomations(env, hst('2027-01-16T09:00'))).queued, 0);
  assert.equal(sent.length, 0);
  assert.equal((await runPostDeliveryAutomations(env, hst('2027-01-16T11:00'))).queued, 1);
});

test('not yet final-paid: an open final invoice is never contacted', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L5', status: 'open', delivered: iso(hst('2027-01-08T10:00')) });
  assert.equal((await runPostDeliveryAutomations(env, NOW)).queued, 0);
  assert.equal(sent.length, 0);
});

test('a session invoice is never the trigger, even if stamped', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L6', milestone: 'session', delivered: iso(hst('2027-01-08T10:00')) });
  assert.equal((await runPostDeliveryAutomations(env, NOW)).queued, 0);
  assert.equal(sent.length, 0);
});

test('not yet delivered (null stamp) is never contacted', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L7', delivered: null });
  assert.equal((await runPostDeliveryAutomations(env, NOW)).queued, 0);
  assert.equal(sent.length, 0);
});

test('no backfill: delivered 90 days ago is outside the 60-day window', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L8', delivered: iso(hst('2026-10-18T10:00')) });
  assert.equal((await runPostDeliveryAutomations(env, NOW)).queued, 0);
  assert.equal(sent.length, 0);
});

test('send-once: hourly re-runs do not queue the same lead again', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L9', delivered: iso(hst('2027-01-08T10:00')) });
  assert.equal((await runPostDeliveryAutomations(env, NOW)).queued, 1);
  assert.equal((await runPostDeliveryAutomations(env, NOW + 3600000)).queued, 0);
  assert.equal((await runPostDeliveryAutomations(env, NOW + 7 * 3600000)).queued, 0);
  assert.equal(sent.length, 1);
});

test('a lead with two delivered projects gets one check-in, not two', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L10', delivered: iso(hst('2027-01-08T10:00')) });
  db.prepare(`INSERT INTO projects (id, lead_id, name, price_cents, status) VALUES ('p-L10b', 'L10', 'Second site', 99700, 'delivered')`).run();
  db.prepare(`INSERT INTO invoices (id, project_id, milestone, amount_cents, status, files_delivered_at) VALUES ('i-L10b', 'p-L10b', 'final', 69700, 'paid', ?)`)
    .run(iso(hst('2027-01-08T12:00')));
  assert.equal((await runPostDeliveryAutomations(env, NOW)).queued, 1);
  assert.equal(sent.length, 1);
});

test('missing name falls back to "there", never an empty greeting', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L11', name: '', email: 'L11@bakery.test', delivered: iso(hst('2027-01-08T10:00')) });
  await runPostDeliveryAutomations(env, NOW);
  assert.equal(sent[0].data.lead.name, 'there');
});

test('example.* test leads are excluded', async () => {
  const { env, db, sent } = makeEnv();
  seed(db, { id: 'L12', email: 'qa@example.com', delivered: iso(hst('2027-01-08T10:00')) });
  assert.equal((await runPostDeliveryAutomations(env, NOW)).queued, 0);
  assert.equal(sent.length, 0);
});

test('fail-soft: one failing queue send does not stop the other leads', async () => {
  const errors = [];
  const orig = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try {
    const { env, db, sent } = makeEnv({ queueFailsFor: 'L13@bakery.test' });
    seed(db, { id: 'L13', delivered: iso(hst('2027-01-08T08:00')) });
    seed(db, { id: 'L14', delivered: iso(hst('2027-01-08T09:00')) });
    const r = await runPostDeliveryAutomations(env, NOW);
    assert.equal(r.queued, 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'L14@bakery.test');
    assert.ok(errors.some((e) => e.includes('post-delivery check-in failed') && e.includes('L13')));
  } finally {
    console.error = orig;
  }
});

test('copy: the check-in makes no testimonial ask, no results claim, and no bare 48-hour turnaround', () => {
  const html = readFileSync(new URL('../src/emails/post-delivery-checkin.html', import.meta.url), 'utf8');
  assert.equal(/testimonial|review|case study|results?|increase|%|reflect|reference|quote|share your|write us/i.test(html), false);
  assert.equal(/48 hours/.test(html), false);
});
