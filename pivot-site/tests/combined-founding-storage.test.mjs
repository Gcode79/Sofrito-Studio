// Fix 3 regression tests — founding application "Anything else?" preservation.
//
// Hermetic harness, mirroring the repo's sibling setup in scripts/test-runtime.js:
//   - scripts/html-loader.mjs serves src/emails/*.html imports as text modules
//     (the same thing Wrangler does for the worker).
//   - DB is an in-memory SQLite (node:sqlite) with the real migrations applied,
//     wrapped in the D1 prepare/bind/first/run/batch surface the worker uses.
//   - CONFIG is a Map-backed KV fake; EMAIL_QUEUE / WEBHOOK_QUEUE capture jobs.
//   - globalThis.fetch is stubbed: only the Turnstile siteverify endpoint
//     answers (success, expected hostname); every other URL throws, so no
//     test can reach a live service. No email is ever sent — jobs are captured.
// Run: node --test tests/founding-message.test.mjs

import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

register('../scripts/html-loader.mjs', import.meta.url);

const { default: worker } = await import('../src/worker.js');

// --- network isolation: Turnstile only, everything else throws -------------
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.startsWith('https://challenges.cloudflare.com/turnstile/v0/siteverify')) {
    return new Response(JSON.stringify({ success: true, hostname: 'sofritostudio.com' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  throw new Error(`network disabled in tests: ${u}`);
};

// --- fakes -------------------------------------------------------------------
function makeHarness() {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8'));
  }
  const wrap = (sql, args = []) => ({
    bind: (...values) => wrap(sql, values),
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: db.prepare(sql).run(...args).changes } }),
  });
  const DB = {
    raw: db,
    prepare: wrap,
    batch: async (statements) => {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
  };
  const kv = new Map();
  const emailJobs = [];
  const webhookJobs = [];
  const tasks = [];
  const env = {
    DB,
    CONFIG: {
      get: async (key) => (kv.has(key) ? kv.get(key) : null),
      put: async (key, value) => { kv.set(key, String(value)); },
    },
    EMAIL_QUEUE: { send: async (job) => { emailJobs.push(job); } },
    WEBHOOK_QUEUE: { send: async (job) => { webhookJobs.push(job); } },
    SITE_URL: 'https://sofritostudio.com',
    TURNSTILE_SECRET_KEY: 'fixture-turnstile-secret',
    NOTIFICATION_EMAIL: 'owner@example.test',
  };
  const ctx = {
    waitUntil: (promise) => { tasks.push(promise); },
    passThroughOnException: () => {},
  };
  return { env, ctx, db, emailJobs, webhookJobs, tasks };
}

const FIXTURE = {
  email: 'applicant@example.test',
  name: 'Fixture Applicant',
  phone: '',
  business_name: 'Fixture Foods',
  business_type: '',
  showcase_link: 'https://instagram.com/fixture',
  fit_reason: 'FIT-UNIQUE-123',
  message: 'MSG-UNIQUE-456',
  turnstile_token: 'fixture-token',
};

async function submit(h, overrides = {}) {
  const request = new Request('https://sofritostudio.com/api/founding-application', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...FIXTURE, ...overrides }),
  });
  const response = await worker.fetch(request, h.env, h.ctx);
  await Promise.all(h.tasks.splice(0));
  return response;
}

function leadRows(h) {
  return h.db.prepare('SELECT * FROM leads').all();
}

// --- cases -------------------------------------------------------------------
test('a. new application: fit_reason stays in leads.message; applicant message preserved as a distinct notes segment', async () => {
  const h = makeHarness();
  const response = await submit(h);
  assert.equal(response.status, 201);

  const rows = leadRows(h);
  assert.equal(rows.length, 1);
  const row = rows[0];

  // leads.message column continues to hold fit_reason — unchanged semantics.
  assert.equal(row.message, 'FIT-UNIQUE-123');

  // notes carries the showcase segment and a separate Anything-else segment.
  assert.ok(row.notes.includes('Showcase: https://instagram.com/fixture'));
  assert.ok(row.notes.includes('Anything else: MSG-UNIQUE-456'));
  const segment = row.notes.split('Anything else: ')[1];
  assert.equal(segment, 'MSG-UNIQUE-456');

  // The two answers never bleed into each other.
  assert.ok(!segment.includes('FIT-UNIQUE-123'));
  assert.ok(!row.notes.includes('FIT-UNIQUE-123'));
});

test('b. lead.new webhook payload carries fit_reason and message as separate fields', async () => {
  const h = makeHarness();
  const response = await submit(h);
  assert.equal(response.status, 201);

  assert.equal(h.webhookJobs.length, 1);
  const job = h.webhookJobs[0];
  assert.equal(job.topic, 'lead.new');
  assert.equal(job.payload.fit_reason, 'FIT-UNIQUE-123');
  assert.equal(job.payload.message, 'MSG-UNIQUE-456');
});

test('c. owner notify job data.app carries message and fit_reason distinctly; ack job unchanged', async () => {
  const h = makeHarness();
  const response = await submit(h);
  assert.equal(response.status, 201);

  const notify = h.emailJobs.find((j) => j.template === 'founding-application-notify.html');
  assert.ok(notify, 'owner notify job enqueued');
  assert.equal(notify.data.app.message, 'MSG-UNIQUE-456');
  assert.equal(notify.data.app.fit_reason, 'FIT-UNIQUE-123');

  // The applicant ack is untouched by this fix: still enqueued, data is { name } only.
  const ack = h.emailJobs.find((j) => j.template === 'founding-application-ack.html');
  assert.ok(ack, 'applicant ack job enqueued');
  assert.deepEqual(Object.keys(ack.data), ['name']);
});

test('d. duplicate submission updates the same row: second message appended as a reapplication, prior notes kept, still one row', async () => {
  const h = makeHarness();
  const first = await submit(h);
  assert.equal(first.status, 201);

  const second = await submit(h, { message: 'MSG-SECOND-789' });
  assert.equal(second.status, 200);
  assert.equal((await second.json()).duplicate, true);

  const rows = leadRows(h);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.message, 'FIT-UNIQUE-123');
  assert.ok(row.notes.includes('Showcase: https://instagram.com/fixture'));
  assert.ok(row.notes.includes('Anything else: MSG-SECOND-789'));
  // v239 production behaviour: prior notes are preserved, never overwritten.
  assert.ok(row.notes.includes('MSG-UNIQUE-456'));
  assert.ok(row.notes.includes('--- Reapplication'));
});

test('e. empty message: notes format is byte-identical to the pre-fix baseline (no Anything-else segment)', async () => {
  const h = makeHarness();
  const response = await submit(h, { message: '' });
  assert.equal(response.status, 201);

  const rows = leadRows(h);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].notes, 'Showcase: https://instagram.com/fixture');
  assert.ok(!rows[0].notes.includes('Anything else:'));
});

// --- combined-candidate cases (owner-directed, Fix 3 extras) ----------------
test('f. triple submission: still one row, exactly one Anything-else segment, showcase intact', async () => {
  const h = makeHarness();
  await submit(h);
  await submit(h);
  const third = await submit(h);
  assert.equal(third.status, 200);
  const rows = leadRows(h);
  assert.equal(rows.length, 1);
  const notes = rows[0].notes;
  assert.equal(notes.split('Anything else:').length - 1, 1);
  assert.equal(notes.split('Showcase:').length - 1, 1);
  assert.ok(notes.includes('Showcase: https://instagram.com/fixture'));
  assert.ok(notes.includes('Anything else: MSG-UNIQUE-456'));
  assert.equal(rows[0].message, 'FIT-UNIQUE-123');
});

test('g. duplicate update with changed showcase + message: new values appended, prior notes preserved', async () => {
  const h = makeHarness();
  await submit(h);
  const second = await submit(h, {
    showcase_link: 'https://instagram.com/fixture-two',
    message: 'MSG-SECOND-789',
  });
  assert.equal(second.status, 200);
  const rows = leadRows(h);
  assert.equal(rows.length, 1);
  const notes = rows[0].notes;
  assert.ok(notes.includes('Showcase: https://instagram.com/fixture-two'));
  assert.ok(notes.includes('Anything else: MSG-SECOND-789'));
  // v239: prior notes kept, new values appended under a reapplication header.
  assert.ok(notes.includes('MSG-UNIQUE-456'));
  assert.ok(notes.includes('--- Reapplication'));
  assert.equal(notes.split('Anything else:').length - 1, 2);
  assert.equal(notes.split('Showcase:').length - 1, 2);
});
