// ============================================================
// Sofrito Studio — founding application lifecycle + rate-limit
// semantics (companion to scripts/verify-founding-status.mjs,
// which pins the spot-counting contract).
//
//   * First submission creates the record under a deterministic
//     email-derived id and queues exactly the two founding
//     emails; a re-post refreshes mutable fields, returns
//     duplicate:true, and queues nothing new.
//   * The 10/min IP limit (KV read-then-write via ctx.waitUntil)
//     is EXACT for serial traffic and APPROXIMATE under
//     concurrency — the concurrency case measures the bound with
//     a latency-injected KV instead of assuming strictness. Rate
//     limiting tolerates this; anything that must be strict (the
//     spot count) is a D1 COUNT, not a KV counter.
//
// No network: fetch is stubbed (Turnstile siteverify only).
// No real email: sends stop at the queue mock.
// ============================================================
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
register('./html-loader.mjs', import.meta.url);
const { default: worker } = await import('../src/worker.js');
const { sha256Hex } = await import('../src/lib/http.js');

const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.startsWith('https://challenges.cloudflare.com/turnstile/')) {
    return Response.json({ success: true, hostname: 'example.test' });
  }
  throw new Error(`test-founding: unexpected fetch to ${u}`);
};
process.on('exit', () => { globalThis.fetch = realFetch; });

const sleep = ms => new Promise(r => setTimeout(r, ms));

function database() {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8'));
  }
  const wrap = (sql, args = []) => ({
    bind: (...values) => wrap(sql, values),
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: db.prepare(sql).run(...args).changes } }),
  });
  return {
    raw: db,
    prepare: wrap,
    batch: async statements => {
      db.exec('BEGIN');
      try {
        const results = [];
        for (const s of statements) results.push(await s.run());
        db.exec('COMMIT');
        return results;
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

// KV mock with optional latency: get snapshots the value at call
// time and returns it after the delay; put writes after the delay.
// That models the production get->put race window faithfully.
function kv(latencyMs = 0) {
  const store = new Map();
  return {
    store,
    get: async key => {
      const v = store.has(key) ? store.get(key) : null;
      if (latencyMs) await sleep(latencyMs);
      return v;
    },
    put: async (key, value) => {
      if (latencyMs) await sleep(latencyMs);
      store.set(key, String(value));
    },
  };
}

function environment(latencyMs = 0) {
  const queued = [];
  return {
    DB: database(),
    CONFIG: kv(latencyMs),
    queued,
    EMAIL_QUEUE: { send: async job => { queued.push(job); } },
    WEBHOOK_QUEUE: { send: async () => {} },
    SITE_URL: 'https://example.test',
    NOTIFICATION_EMAIL: 'owner@example.test',
    ADMIN_KEY: 'test-admin-key',
    TURNSTILE_SECRET_KEY: 'test-secret',
  };
}

async function call(env, request) {
  const tasks = [];
  const ctx = { waitUntil: p => tasks.push(Promise.resolve(p).catch(() => {})) };
  const res = await worker.fetch(request, env, ctx);
  await Promise.all(tasks);
  await Promise.all(tasks); // drain anything scheduled while draining
  return res;
}

function post(body, ip) {
  return new Request('https://example.test/api/founding-application', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify(body),
  });
}

const APPLICATION = {
  email: 'maria@delgados.example',
  name: 'Maria Delgado',
  business_name: "Delgado's Kitchen",
  business_type: 'restaurant',
  showcase_link: 'https://instagram.com/delgados.kitchen',
  fit_reason: 'Family recipes, no website.',
  turnstile_token: 'test-token',
};

test('lifecycle: create queues both founding emails; duplicate refreshes without re-notifying', async () => {
  const env = environment();
  const res = await call(env, post(APPLICATION, '203.0.113.10'));
  assert.equal(res.status, 201);
  const expectedId = `founding_${(await sha256Hex(APPLICATION.email)).slice(0, 24)}`;
  assert.equal((await res.json()).id, expectedId, 'record id is derived from the email hash');
  assert.deepEqual(env.queued.map(j => j.template).sort(),
    ['founding-application-ack.html', 'founding-application-notify.html'],
    'both founding emails are queued on first submission');

  const again = await call(env, post({ ...APPLICATION, fit_reason: 'Updated fit reason.' }, '203.0.113.11'));
  assert.equal(again.status, 200);
  assert.equal((await again.json()).duplicate, true);
  assert.equal(env.queued.length, 2, 'a duplicate re-post queues no new email');
  const row = env.DB.raw.prepare('SELECT message FROM leads WHERE id = ?').get(expectedId);
  assert.equal(row.message, 'Updated fit reason.', 'mutable fields refresh on re-post');
});

test('rate limit: the 11th serial submission in a minute is refused', async () => {
  const env = environment();
  let last;
  for (let i = 0; i < 11; i++) {
    last = await call(env, post({ ...APPLICATION, email: `serial${i}@example.test` }, '198.51.100.7'));
  }
  assert.equal(last.status, 429, 'serial submissions hit the limit exactly at 10/min');
});

test('rate limit: KV counter is approximate under concurrency, and the loss is bounded', async () => {
  const env = environment(10); // 10 ms KV latency opens the get->put window
  const responses = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      call(env, post({ ...APPLICATION, email: `burst${i}@example.test` }, '198.51.100.9')))
  );
  const refused = responses.filter(r => r.status === 429).length;
  const finalCount = parseInt(env.CONFIG.store.get('rl:founding:198.51.100.9') || '0', 10);
  // Concurrent readers snapshot stale values, so increments are
  // lost: the stored count lands strictly below the 20 attempts.
  // The bound on the loss is the number of requests in flight
  // inside the window — documented, accepted semantics for a
  // rate limiter; no KV mechanism at $0 makes this strict, and
  // nothing strict depends on it (spots are a D1 COUNT).
  assert.ok(finalCount >= 1 && finalCount < 20,
    `expected lost updates under concurrency, final count ${finalCount}`);
  assert.ok(refused < 10, `limiter under-enforces during a burst (refused ${refused}/20)`);
});

// ---- record ownership: owner notes survive an applicant re-post ----
// PATCH /api/leads/:id writes the owner's CRM notes into the same
// notes column this handler stamps with "Showcase: <link>". Before
// the 2026-11-09 fix, a duplicate submission overwrote the column
// unconditionally and destroyed the owner's notes.
test('record ownership: owner CRM notes survive an applicant re-post', async () => {
  const env = environment();
  const first = await call(env, post(APPLICATION, '203.0.113.20'));
  assert.equal(first.status, 201);
  const id = (await first.json()).id;

  const patch = await call(env, new Request(`https://example.test/api/leads/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-admin-key' },
    body: JSON.stringify({ notes: 'Called 2026-11-09 — wants the truck wrap too.' }),
  }));
  assert.equal(patch.status, 200);

  const repost = await call(env, post(
    { ...APPLICATION, showcase_link: 'https://instagram.com/delgados.kitchen.new' }, '203.0.113.21'));
  assert.equal(repost.status, 200);
  const row = env.DB.raw.prepare('SELECT notes FROM leads WHERE id = ?').get(id);
  assert.equal(row.notes, 'Called 2026-11-09 — wants the truck wrap too.',
    'owner notes must not be overwritten by an applicant re-post');
});

test('record ownership: the applicant showcase stamp still refreshes when the owner has not edited notes', async () => {
  const env = environment();
  const first = await call(env, post(APPLICATION, '203.0.113.22'));
  const id = (await first.json()).id;
  const repost = await call(env, post(
    { ...APPLICATION, showcase_link: 'https://instagram.com/delgados.kitchen.new' }, '203.0.113.23'));
  assert.equal(repost.status, 200);
  const row = env.DB.raw.prepare('SELECT notes FROM leads WHERE id = ?').get(id);
  assert.equal(row.notes, 'Showcase: https://instagram.com/delgados.kitchen.new',
    'an unedited applicant stamp refreshes to the newest showcase link');
});
