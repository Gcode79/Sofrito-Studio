// Re-run safety for the one-time A/B termination, and the deploy guard.
// Hermetic: in-memory SQLite with the real migrations and a fake KV.
//
// Run: node --import ./tests/html-loader.mjs --test tests/ab-termination-and-guards.test.mjs

import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { terminatePageAbTestsOnce } = await import('../src/lib/automations.js');

function makeEnv({ kvGetFails = false, kvPutFails = false, dbFails = false } = {}) {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8'));
  }
  const kv = new Map();
  const counters = { updates: 0 };
  const env = {
    CONFIG: {
      get: async (key) => {
        if (kvGetFails) throw new Error('kv read down');
        return kv.has(key) ? kv.get(key) : null;
      },
      put: async (key, value) => {
        if (kvPutFails) throw new Error('kv write down');
        kv.set(key, String(value));
      },
    },
    DB: {
      prepare: (sql) => ({
        run: async () => {
          if (sql.startsWith('UPDATE ab_tests')) {
            counters.updates += 1;
            if (dbFails) throw new Error('d1 down');
          }
          return db.prepare(sql).run();
        },
      }),
    },
  };
  return { env, db, kv, counters };
}

function addPageTest(db, id, status = 'running') {
  db.prepare(
    "INSERT INTO ab_tests (id, name, entity, status, start_at) VALUES (?, ?, 'page', ?, '2026-12-01T00:00:00Z')"
  ).run(id, `test ${id}`, status);
}

const statusOf = (db, id) => db.prepare('SELECT status, winner_variant FROM ab_tests WHERE id = ?').get(id);

test('first run terminates running page tests and sets the flag', async () => {
  const { env, db, kv } = makeEnv();
  addPageTest(db, 'ab_old');
  assert.equal(await terminatePageAbTestsOnce(env), 'terminated');
  assert.deepEqual({ ...statusOf(db, 'ab_old') }, { status: 'completed', winner_variant: 'control' });
  assert.equal(kv.get('ab_test_terminated'), '1');
});

test('second run is a no-op: no UPDATE issued, and a later test is not touched', async () => {
  const { env, db, counters } = makeEnv();
  addPageTest(db, 'ab_old');
  await terminatePageAbTestsOnce(env);
  const updatesAfterFirst = counters.updates;

  addPageTest(db, 'ab_new'); // started after the one-time termination
  assert.equal(await terminatePageAbTestsOnce(env), 'already-done');
  assert.equal(counters.updates, updatesAfterFirst, 'no UPDATE on re-run');
  assert.equal(statusOf(db, 'ab_new').status, 'running', 'new test left running');
});

test('re-run stays safe even if the flag was written but the UPDATE failed', async () => {
  const { env, db, counters } = makeEnv({ dbFails: true });
  addPageTest(db, 'ab_old');
  assert.equal(await terminatePageAbTestsOnce(env), 'failed');
  assert.equal(await terminatePageAbTestsOnce(env), 'already-done', 'not retried automatically');
  assert.equal(counters.updates, 1);
});

test('KV read failure skips termination entirely (no blind UPDATE)', async () => {
  const { env, db, counters } = makeEnv({ kvGetFails: true });
  addPageTest(db, 'ab_old');
  assert.equal(await terminatePageAbTestsOnce(env), 'skipped');
  assert.equal(counters.updates, 0);
  assert.equal(statusOf(db, 'ab_old').status, 'running');
});

test('KV write failure before the UPDATE skips termination', async () => {
  const { env, db, counters } = makeEnv({ kvPutFails: true });
  addPageTest(db, 'ab_old');
  assert.equal(await terminatePageAbTestsOnce(env), 'skipped');
  assert.equal(counters.updates, 0);
  assert.equal(statusOf(db, 'ab_old').status, 'running');
});

test('deploy guard refuses and points to the SOP', () => {
  const r = spawnSync(process.execPath, ['scripts/deploy-guard.mjs'], { cwd: process.cwd(), encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /upload-compare-flip/);
  assert.match(r.stderr, /ops\/sops\/deploy\.md/);
});
