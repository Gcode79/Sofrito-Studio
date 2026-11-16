// Partner signup Sheets-logging candidate — hermetic tests.
// Covers: fresh signup enqueues exactly one owner notification carrying the
// non-sensitive fields and NEVER the payout_details; returning signup
// enqueues nothing; the signup responses themselves are unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handlePartnerSignup } from '../src/lib/affiliates.js';

const SECRET_DETAIL = 'SECRET-HANDLE-7f3a9';

function makeEnv({ existing = null } = {}) {
  const sent = [];
  const inserted = [];
  const stmt = (sql) => ({
    _sql: sql,
    _binds: [],
    bind(...args) { this._binds = args; return this; },
    async first() {
      if (sql.includes('FROM affiliates WHERE email')) return existing;
      if (sql.includes('FROM affiliates WHERE code')) return null;
      return null;
    },
    async run() {
      if (sql.startsWith('INSERT INTO affiliates')) inserted.push(this._binds);
      return { meta: { changes: 1 } };
    },
  });
  const env = {
    SITE_URL: 'https://sofritostudio.com',
    TURNSTILE_SECRET_KEY: 'test-secret',
    NOTIFICATION_EMAIL: 'owner@example.com',
    DB: {
      prepare: (sql) => stmt(sql),
      async batch(stmts) { return stmts.map(() => ({ meta: { changes: 1 } })); },
    },
    CONFIG: {
      async get() { return null; },
      async put() {},
    },
    EMAIL_QUEUE: {
      async send(job) { sent.push(job); },
    },
  };
  return { env, sent, inserted };
}

function makeCtx() {
  const pending = [];
  return { pending, ctx: { waitUntil: (p) => pending.push(p) } };
}

function signupRequest() {
  return new Request('https://sofritostudio.com/api/partners/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Test Person',
      email: 'partner-test@example.com',
      payout_method: 'cashapp',
      payout_details: SECRET_DETAIL,
      turnstile_token: 'token',
    }),
  });
}

// Turnstile: answer the siteverify call with a success for our hostname.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  if (String(url).includes('challenges.cloudflare.com')) {
    return new Response(JSON.stringify({ success: true, hostname: 'sofritostudio.com' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return realFetch(url, opts);
};

test('fresh signup: 201, one notify email, fields present, payout_details absent', async () => {
  const { env, sent, inserted } = makeEnv();
  const { ctx, pending } = makeCtx();
  const res = await handlePartnerSignup(signupRequest(), env, ctx);
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(body.code);
  assert.equal(inserted.length, 1);
  await Promise.all(pending);
  assert.equal(sent.length, 1);
  const job = sent[0];
  assert.equal(job.to, 'owner@example.com');
  assert.equal(job.subject, 'New partner signup: Test Person');
  assert.equal(job.log_type, 'partner-signup-notify');
  assert.ok(job.html.includes(body.code), 'html carries the referral code');
  assert.ok(job.html.includes('aff_'), 'html carries the affiliate id');
  assert.ok(job.html.includes('partner-test@example.com'), 'html carries the email');
  assert.ok(job.html.includes('cashapp'), 'html carries the payout method');
  assert.ok(job.html.includes('partners.html'), 'html carries the source identity');
  assert.ok(!job.html.includes(SECRET_DETAIL), 'html must NOT carry payout_details');
  assert.ok(!JSON.stringify(job).includes(SECRET_DETAIL), 'no part of the job may carry payout_details');
});

test('returning signup: 200 returning, no notify email, no insert', async () => {
  const { env, sent, inserted } = makeEnv({ existing: { code: 'TESTPE-AB12' } });
  const { ctx, pending } = makeCtx();
  const res = await handlePartnerSignup(signupRequest(), env, ctx);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.returning, true);
  assert.equal(body.code, 'TESTPE-AB12');
  await Promise.all(pending);
  assert.equal(sent.length, 0);
  assert.equal(inserted.length, 0);
});
