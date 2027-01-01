// Audit follow-ups (defensive; no change for valid input):
//   1. malformed scoring/weights KV must not fail lead capture (/api/contact)
//   2. /api/partners/click is limited per IP (120/min); over-limit is silent
//   3. the Turnstile siteverify call carries a timeout signal and fails closed
//
// Hermetic: in-memory SQLite with the real migrations, KV and queues faked,
// network disabled except the Turnstile stub.
//
// Run: node --import ./tests/html-loader.mjs --test tests/audit-remaining.test.mjs

import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { default: worker } = await import('../src/worker.js');

// Turnstile behaviour is controlled per test through this mode.
let turnstileMode = 'ok';
const turnstileCalls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith('https://challenges.cloudflare.com/turnstile/v0/siteverify')) {
    turnstileCalls.push({ hasSignal: init.signal instanceof AbortSignal });
    if (turnstileMode === 'timeout') {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }
    return new Response(JSON.stringify({ success: true, hostname: 'sofritostudio.com' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  throw new Error(`network disabled in tests: ${u}`);
};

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
  const tasks = [];
  const env = {
    DB,
    CONFIG: {
      get: async (key) => (kv.has(key) ? kv.get(key) : null),
      put: async (key, value) => { kv.set(key, String(value)); },
    },
    ASSETS: { fetch: async () => new Response('<html>asset</html>', { status: 200 }) },
    EMAIL_QUEUE: { send: async () => {} },
    WEBHOOK_QUEUE: { send: async () => {} },
    SITE_URL: 'https://sofritostudio.com',
    ADMIN_KEY: 'fixture-admin-key',
    TURNSTILE_SECRET_KEY: 'fixture-turnstile-secret',
    NOTIFICATION_EMAIL: 'owner@example.test',
  };
  const ctx = {
    waitUntil: (promise) => { tasks.push(promise); },
    passThroughOnException: () => {},
  };
  return { env, ctx, db, kv, tasks };
}

function contact(h, ip = '203.0.113.50', i = 0) {
  return worker.fetch(new Request('https://sofritostudio.com/api/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify({
      name: `Visitor ${i}`,
      email: `visitor${i}@example.test`,
      message: `Audit follow-up contact number ${i}.`,
      turnstile_token: 'fixture-token',
    }),
  }), h.env, h.ctx);
}

function click(h, ip, code) {
  return worker.fetch(new Request('https://sofritostudio.com/api/partners/click', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify({ code, landing_page: '/' }),
  }), h.env, h.ctx);
}

function seedAffiliate(h, code = 'ALPHA-1') {
  h.db.exec(`INSERT INTO affiliates (id, code, name, email, payout_method, status)
             VALUES ('aff_1', '${code}', 'Fixture Partner', 'partner@example.test', 'zelle', 'active')`);
}

test('malformed scoring/weights KV does not fail lead capture', async () => {
  const h = makeHarness();
  h.kv.set('scoring/weights', '{not json');
  const response = await contact(h);
  assert.equal(response.status, 201, 'contact accepted with defaults, not 500');
  const row = h.db.prepare('SELECT COUNT(*) AS n FROM leads').get();
  assert.equal(row.n, 1);
});

test('partner click: first 120 from one IP are tracked, the 121st is dropped silently', async () => {
  const h = makeHarness();
  seedAffiliate(h);
  const shapes = [];
  for (let i = 0; i < 121; i++) {
    const res = await click(h, '203.0.113.60', 'ALPHA-1');
    assert.equal(res.status, 200, `click ${i + 1} status`);
    shapes.push((await res.json()).tracked);
  }
  assert.equal(shapes.filter(Boolean).length, 120);
  assert.equal(shapes[120], false, 'over-limit response has the unknown-code shape');
  assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM affiliate_clicks').get().n, 120);
});

test('partner click limit is per IP: a second IP is unaffected', async () => {
  const h = makeHarness();
  seedAffiliate(h);
  for (let i = 0; i < 120; i++) await click(h, '203.0.113.61', 'ALPHA-1');
  const res = await click(h, '203.0.113.62', 'ALPHA-1');
  assert.equal((await res.json()).tracked, true);
});

test('Turnstile call carries a timeout signal and fails closed on timeout', async () => {
  const h = makeHarness();
  turnstileMode = 'timeout';
  turnstileCalls.length = 0;
  try {
    const response = await contact(h, '203.0.113.70', 1);
    assert.equal(response.status, 422, 'timeout is treated as failed verification');
    assert.equal(turnstileCalls.length >= 1 && turnstileCalls.every((c) => c.hasSignal), true,
      'every siteverify call passes an AbortSignal');
    assert.equal(h.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 0, 'no lead written');
  } finally {
    turnstileMode = 'ok';
  }
});
