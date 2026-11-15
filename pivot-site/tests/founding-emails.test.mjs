// Regression tests for FIX 2 — Sofrito founding emails.
//
// Drives the EXPORTED processEmailMessage(env, job) from src/lib/email.js
// against a fully fake env:
//   - CONFIG  = Map-backed fake KV
//   - DB      = fake D1 that records statements and absorbs all writes
//   - fetch   = globalThis.fetch is REPLACED by a capturing stub before any
//               production code runs, so no real network call is possible.
//
// Run from the pivot-site directory:
//   node --import ./tests/html-loader.mjs --test tests/founding-emails.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { processEmailMessage, REPO_EMAIL_TEMPLATES } from '../src/lib/email.js';

// ---------------------------------------------------------------- fixtures
const APP = {
  id: 'founding_testfixture01',
  created_at: '2026-11-14T12:00:00.000Z',
  name: 'Test Applicant',
  email: 'applicant@example.test',
  phone: '+1 555 010 2030',
  business_name: 'Test Taqueria',
  business_type: 'Food Truck',
  showcase_link: 'https://instagram.com/testtaqueria.example',
  fit_reason: 'Distinctive fit reason ZXQ-42.',
};

const ACK_SUBJECT = 'We got your founding application — Sofrito Studio';
const NOTIFY_SUBJECT = `New founding application: ${APP.name} — ${APP.business_name}`;

// ------------------------------------------------------------- fake env/DB
function makeFakeDb() {
  const statements = [];
  return {
    statements,
    prepare(sql) {
      return {
        bind(...params) {
          const stmt = {
            sql,
            params,
            first: async () => null,
            run: async () => ({ success: true, meta: { changes: 1 } }),
          };
          statements.push(stmt);
          return stmt;
        },
      };
    },
    async batch(stmts) {
      for (const s of stmts) statements.push({ batched: s.sql, params: s.params });
      return stmts.map(() => ({ success: true }));
    },
  };
}

function makeEnv(kvEntries = []) {
  const kv = new Map(kvEntries);
  return {
    CONFIG: {
      async get(key) {
        return kv.has(key) ? kv.get(key) : null;
      },
      async put(key, value) {
        kv.set(key, String(value));
      },
    },
    DB: makeFakeDb(),
    SITE_URL: 'https://sofritostudio.com',
    // Fake credentials: sendResend() refuses to call fetch without a key, so
    // a non-empty placeholder is required to exercise the send path. It is
    // only ever sent to the fetch stub below, never to a network.
    RESEND_API_KEY: 'test-resend-key-not-real',
    RESEND_FROM: 'hello@sofritostudio.com',
    RESEND_FROM_NAME: 'Sofrito Studio',
  };
}

// ------------------------------------------------------------ fetch stub
let fetchCalls = [];
function installFetchStub() {
  fetchCalls = [];
  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url: String(url), opts });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 'test-id' }),
    };
  };
}

function sentHtml() {
  assert.equal(fetchCalls.length, 1, 'expected exactly one fetch call (the Resend send)');
  assert.equal(
    fetchCalls[0].url,
    'https://api.resend.com/emails',
    'the only fetch call must be the stubbed Resend endpoint'
  );
  return JSON.parse(fetchCalls[0].opts.body).html;
}

// ------------------------------------------------------------------ tests
test('registry: both founding templates are registered under their exact file names', () => {
  assert.equal(typeof REPO_EMAIL_TEMPLATES['founding-application-ack.html'], 'string');
  assert.equal(typeof REPO_EMAIL_TEMPLATES['founding-application-notify.html'], 'string');
});

test('(a) ack job, KV empty: renders repo template with $997, no $797, name + next steps', async () => {
  installFetchStub();
  const env = makeEnv();
  await processEmailMessage(env, {
    kind: 'email',
    to: APP.email,
    template: 'founding-application-ack.html',
    subject: ACK_SUBJECT,
    data: { name: APP.name },
    emails_sent_id: 'test-ack-sent-1',
    email_log_id: 'test-ack-log-1',
  });
  const html = sentHtml();
  assert.ok(html.includes('$997'), 'ack must quote the locked $997 founding sprint');
  assert.ok(!html.includes('$797'), 'ack must not contain the old $797 price');
  assert.ok(html.includes(APP.name), 'ack must contain the substituted applicant name');
  assert.ok(html.includes('two business days'), 'ack must contain the reply-within-two-business-days next step');
  assert.ok(html.includes('$400 Sofrito Session'), 'ack must contain the $400 Session next step');
});

test('(b) notify job, KV empty: renders all submitted application details', async () => {
  installFetchStub();
  const env = makeEnv();
  await processEmailMessage(env, {
    kind: 'email',
    to: 'owner@example.test',
    template: 'founding-application-notify.html',
    subject: NOTIFY_SUBJECT,
    data: { app: APP },
    emails_sent_id: 'test-notify-sent-1',
    email_log_id: 'test-notify-log-1',
  });
  const html = sentHtml();
  for (const expected of [APP.name, APP.email, APP.phone, APP.business_name, APP.business_type, APP.showcase_link, APP.fit_reason]) {
    assert.ok(html.includes(expected), `notify HTML must contain submitted value: ${expected}`);
  }
});

test('(c) KV override for the ack key wins over the repo template (precedence preserved)', async () => {
  installFetchStub();
  const env = makeEnv([['templates/emails/founding-application-ack.html', '<p>OVERRIDE</p>']]);
  await processEmailMessage(env, {
    kind: 'email',
    to: APP.email,
    template: 'founding-application-ack.html',
    subject: ACK_SUBJECT,
    data: { name: APP.name },
    emails_sent_id: 'test-ack-sent-2',
    email_log_id: 'test-ack-log-2',
  });
  const html = sentHtml();
  assert.equal(html, '<p>OVERRIDE</p>', 'KV override must be sent verbatim, ahead of the repo template');
});

test('(d) unknown template with no job.html still falls back to <p>subject</p>', async () => {
  installFetchStub();
  const env = makeEnv();
  await processEmailMessage(env, {
    kind: 'email',
    to: APP.email,
    template: 'no-such-template.html',
    subject: 'Fallback Subject QW-7',
    data: {},
    emails_sent_id: 'test-fallback-sent-1',
    email_log_id: 'test-fallback-log-1',
  });
  const html = sentHtml();
  assert.equal(html, '<p>Fallback Subject QW-7</p>');
});
