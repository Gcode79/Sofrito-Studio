// MER-004: concurrency test for the D1 contact-IP limiter (migration 0022).
//
// The limiter in /api/contact is a single INSERT ... ON CONFLICT ... RETURNING
// statement, so the increment and the cap check cannot interleave. This file
// proves it under concurrent load, and proves the test can detect the failure
// mode it guards against: a non-atomic read-modify-write (SELECT, then await,
// then UPDATE) must FAIL the cap invariant.
//
// TEST CODE ONLY. No production code, no migration, no deployment. Hermetic:
// in-memory SQLite with the real migrations, network disabled except the
// Turnstile stub.
//
// Run: node --import ./tests/html-loader.mjs --test tests/mer-004-d1-limiter-concurrency.test.mjs

import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers';

register('../scripts/html-loader.mjs', import.meta.url);

const { default: worker } = await import('../src/worker.js');

const LIMIT = 10;          // handleContact: ipCount > 10 => 429
const BURST = 25;          // concurrent attempts from one IP

// network isolation: Turnstile only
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

// Harness. `nonAtomicLimiter` swaps ONLY the contact-IP counter statement for a
// seeded read-modify-write variant; everything else is the real D1 path.
function makeHarness({ nonAtomicLimiter = false } = {}) {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8'));
  }
  const isCounterUpsert = (sql) => sql.includes('rate_limit_counters') && sql.includes('RETURNING count');

  const wrap = (sql, args = []) => ({
    bind: (...values) => wrap(sql, values),
    first: async () => {
      if (nonAtomicLimiter && isCounterUpsert(sql)) {
        // SEEDED FAILURE: read the window, yield, then write. Concurrent
        // requests that read before any write all compute the same count.
        const [key, nowS, cutoff] = args;
        const cur = db.prepare('SELECT window_start, count FROM rate_limit_counters WHERE key = ?').get(key);
        await new Promise((resolve) => setImmediate(resolve));
        const inWindow = cur && cur.window_start > cutoff;
        const count = inWindow ? cur.count + 1 : 1;
        const windowStart = inWindow ? cur.window_start : nowS;
        db.prepare(
          `INSERT INTO rate_limit_counters (key, window_start, count) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET count = excluded.count, window_start = excluded.window_start`
        ).run(key, windowStart, count);
        return { count };
      }
      return db.prepare(sql).get(...args) || null;
    },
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
  return { env, ctx, db, tasks };
}

function contactRequest(ip, i) {
  return new Request('https://sofritostudio.com/api/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify({
      name: `Visitor ${i}`,
      email: `visitor${i}.${ip.replace(/\W/g, '')}@example.test`,
      message: `Concurrent contact attempt number ${i}.`,
      turnstile_token: 'fixture-token',
    }),
  });
}

// Fires BURST requests at once from one IP. Returns the HTTP statuses in order.
async function burst(h, ip, n = BURST) {
  const responses = await Promise.all(
    Array.from({ length: n }, (_, i) => worker.fetch(contactRequest(ip, i), h.env, h.ctx))
  );
  await Promise.all(h.tasks.splice(0));
  return responses.map((r) => r.status);
}

// The invariant the limiter exists to enforce: exactly LIMIT admitted, the rest 429.
function assertCapHeld(statuses) {
  const admitted = statuses.filter((s) => s === 200 || s === 201).length;
  const limited = statuses.filter((s) => s === 429).length;
  assert.equal(admitted, LIMIT, `admitted ${admitted}, expected exactly ${LIMIT} (statuses: ${statuses.join(',')})`);
  assert.equal(limited, BURST - LIMIT, `429s ${limited}, expected ${BURST - LIMIT}`);
}

function storedCount(h, ip) {
  const row = h.db.prepare('SELECT count FROM rate_limit_counters WHERE key = ?')
    .get(`rl:contact-ip:${ip}`);
  return row ? row.count : null;
}

// ---------------------------------------------------------------------------

test('atomic D1 limiter: 25 concurrent contact posts from one IP admit exactly 10', async () => {
  const h = makeHarness();
  const statuses = await burst(h, '203.0.113.10');
  assertCapHeld(statuses);
});

test('atomic D1 limiter: stored counter records every attempt (no lost increments)', async () => {
  const h = makeHarness();
  await burst(h, '203.0.113.11');
  assert.equal(storedCount(h, '203.0.113.11'), BURST);
});

test('atomic D1 limiter: counters are per IP (a second IP is unaffected by the first)', async () => {
  const h = makeHarness();
  await burst(h, '203.0.113.12');
  const other = await burst(h, '203.0.113.13', 3);
  assert.deepEqual(other, [201, 201, 201]);
});

test('seeded non-atomic read-modify-write must FAIL the cap invariant', async () => {
  const h = makeHarness({ nonAtomicLimiter: true });
  const statuses = await burst(h, '203.0.113.14');
  const admitted = statuses.filter((s) => s === 200 || s === 201).length;
  // The seeded variant over-admits under concurrency. The invariant check must
  // reject it, otherwise the atomic test above proves nothing.
  assert.ok(admitted > LIMIT, `seeded variant admitted ${admitted}; expected over-admission to be observable`);
  assert.throws(() => assertCapHeld(statuses), /admitted \d+, expected exactly 10/);
});
