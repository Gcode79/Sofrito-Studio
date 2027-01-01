// Hardening regression tests (2026-12-31) — locks in the defensive fixes for:
//   1. malformed A/B cookies must not crash the homepage (per-cookie try/catch)
//   2. malformed KV JSON must not 500 /api/packages or /api/config (guarded parse)
//   3. /api/events clamps unbounded fields and rate-limits per IP
//   4. PATCH /api/leads/:id rejects unknown status values (automation-sweep safety)
// Hermetic harness mirroring tests/combined-founding-storage.test.mjs.
//
// Run: node --import ./tests/html-loader.mjs --test tests/http-hardening.test.mjs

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
  const assetHits = [];
  const env = {
    DB,
    // Map-backed KV fake; expirationTtl accepted and ignored (fixed windows
    // are keyed by bucket, so counters never need real expiry in tests).
    CONFIG: {
      get: async (key) => (kv.has(key) ? kv.get(key) : null),
      put: async (key, value) => { kv.set(key, String(value)); },
    },
    // Static-asset stub: the A/B serving path fetches /index.html internally.
    ASSETS: { fetch: async (req) => { assetHits.push(String(req.url)); return new Response('<html>asset</html>', { status: 200 }); } },
    EMAIL_QUEUE: { send: async (job) => { emailJobs.push(job); } },
    WEBHOOK_QUEUE: { send: async (job) => { webhookJobs.push(job); } },
    SITE_URL: 'https://sofritostudio.com',
    ADMIN_KEY: 'fixture-admin-key',
    TURNSTILE_SECRET_KEY: 'fixture-turnstile-secret',
    NOTIFICATION_EMAIL: 'owner@example.test',
  };
  const ctx = {
    waitUntil: (promise) => { tasks.push(promise); },
    passThroughOnException: () => {},
  };
  return { env, ctx, db, kv, emailJobs, webhookJobs, tasks, assetHits };
}

function silenceConsole() {
  const noop = () => {};
  const original = { log: console.log, warn: console.warn, error: console.error };
  console.log = noop; console.warn = noop; console.error = noop;
  return () => Object.assign(console, original);
}

// --- 1. malformed cookies cannot crash the homepage --------------------------
test('homepage serves 200 with a malformed A/B cookie value (no URIError escape)', async () => {
  const h = makeHarness();
  const restore = silenceConsole();
  try {
    for (const cookie of [
      'sofrito_ab_page=%',                 // decodeURIComponent throws
      'sofrito_ab_vid=%E0%A4%A',           // truncated UTF-8 percent-escape
      'sofrito_ab_page=variant=with=equals', // '=' inside the value
      'garbage-cookie-no-equals',          // no '=' at all
    ]) {
      const response = await worker.fetch(
        new Request('https://sofritostudio.com/', { headers: { cookie } }),
        h.env,
        h.ctx
      );
      assert.equal(response.status, 200, `cookie failed: ${cookie}`);
    }
    // A well-formed cookie still flows through and the asset is served.
    const ok = await worker.fetch(
      new Request('https://sofritostudio.com/', { headers: { cookie: 'sofrito_ab_page=control' } }),
      h.env,
      h.ctx
    );
    assert.equal(ok.status, 200);
    assert.equal(h.assetHits.length, 5);
  } finally {
    restore();
  }
});

// --- 2. malformed KV JSON falls back instead of 500ing -----------------------
test('/api/packages serves fallback prices when packages/<slug> KV is malformed', async () => {
  const h = makeHarness();
  h.kv.set('packages/session', '{not valid json');
  const response = await worker.fetch(new Request('https://sofritostudio.com/api/packages'), h.env, h.ctx);
  assert.equal(response.status, 200);
  const data = await response.json();
  const session = data.packages.find((p) => p.slug === 'session');
  assert.ok(session, 'session package present');
  assert.equal(session.price_cents, 40000, 'fallback price used');
});

test('/api/config serves defaults when site/config KV is malformed', async () => {
  const h = makeHarness();
  h.kv.set('site/config', 'oops');
  const response = await worker.fetch(new Request('https://sofritostudio.com/api/config'), h.env, h.ctx);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.email, 'hello@sofritostudio.com');
  assert.equal(data.session_url, null);
});

// --- 3. /api/events clamps and rate-limits -----------------------------------
test('/api/events clamps oversized name/page_url and truncates huge properties', async () => {
  const h = makeHarness();
  const response = await worker.fetch(
    new Request('https://sofritostudio.com/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'x'.repeat(200),
        session: 's'.repeat(500),
        page_url: 'https://sofritostudio.com/' + 'p'.repeat(1000),
        properties: { blob: 'a'.repeat(10000), keep: 1 },
      }),
    }),
    h.env,
    h.ctx
  );
  assert.equal(response.status, 200);
  await Promise.all(h.tasks.splice(0));
  const row = h.db.prepare('SELECT event_name, session, page_url, properties FROM events').all()[0];
  assert.equal(row.event_name.length, 64);
  assert.equal(row.session.length, 64);
  assert.equal(row.page_url.length, 512);
  const stored = JSON.parse(row.properties);
  assert.equal(stored.truncated, true, 'oversized properties collapse to a key list');
  assert.deepEqual(stored.keys, ['blob', 'keep']);
});

test('/api/events rejects more than 30 events per fixed window from one IP', async () => {
  const h = makeHarness();
  const restore = silenceConsole();
  try {
    let last = null;
    for (let i = 0; i < 35; i++) {
      last = await worker.fetch(
        new Request('https://sofritostudio.com/api/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.9' },
          body: JSON.stringify({ name: 'beacon' }),
        }),
        h.env,
        h.ctx
      );
      if (i < 30) assert.equal(last.status, 200, `event ${i + 1} should pass`);
    }
    assert.equal(last.status, 429, 'the 31st event in the window is rate-limited');
  } finally {
    restore();
  }
});

// --- 4. lead status whitelist ------------------------------------------------
test('PATCH /api/leads/:id rejects unknown statuses and accepts known ones', async () => {
  const h = makeHarness();
  h.db.exec(
    "INSERT INTO leads(id,created_at,name,email,status) VALUES('lead-1','2026-01-01','Fixture','fixture@example.test','new')"
  );
  const patch = (body) =>
    worker.fetch(new Request('https://sofritostudio.com/api/leads/lead-1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fixture-admin-key' },
      body: JSON.stringify(body),
    }), h.env, h.ctx);

  const bad = await patch({ status: 'w0n' });
  assert.equal(bad.status, 422);
  const afterBad = h.db.prepare("SELECT status FROM leads WHERE id='lead-1'").get();
  assert.equal(afterBad.status, 'new', 'rejected status is not written');

  const good = await patch({ status: 'won', notes: 'x'.repeat(5000) });
  assert.equal(good.status, 200);
  await Promise.all(h.tasks.splice(0));
  const afterGood = h.db.prepare("SELECT status, notes, (SELECT COUNT(*) FROM projects) AS projects FROM leads WHERE id='lead-1'").get();
  assert.equal(afterGood.status, 'won');
  assert.equal(afterGood.notes.length, 4000, 'notes clamped to 4000 chars');
  assert.equal(afterGood.projects, 1, 'won status still creates the project row');

  // legacy alias still accepted
  const legacy = h.makeSecond = makeHarness();
  legacy.db.exec(
    "INSERT INTO leads(id,created_at,name,email,status) VALUES('lead-2','2026-01-01','Fixture2','fixture2@example.test','new')"
  );
  const alias = await worker.fetch(new Request('https://sofritostudio.com/api/leads/lead-2', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fixture-admin-key' },
    body: JSON.stringify({ status: 'complete' }),
  }), legacy.env, legacy.ctx);
  assert.equal(alias.status, 200);
  await Promise.all(legacy.tasks.splice(0));
  assert.equal(legacy.db.prepare("SELECT status FROM leads WHERE id='lead-2'").get().status, 'complete');
});

// --- 5. newsletter stays green with Buttondown unreachable --------------------
test('/api/newsletter records the subscriber and survives Buttondown failure', async () => {
  const h = makeHarness();
  const restore = silenceConsole();
  try {
    const response = await worker.fetch(
      new Request('https://sofritostudio.com/api/newsletter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'reader@example.test', source: 'test' }),
      }),
      h.env,
      h.ctx
    );
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.ok, true);
    assert.equal(data.guide_url, undefined, 'no link until a guide file is published');
    const row = h.db.prepare("SELECT email FROM newsletter_subscribers WHERE email='reader@example.test'").get();
    assert.ok(row, 'subscriber recorded locally even when Buttondown is down');
  } finally {
    restore();
  }
});
