// ============================================================
// Sofrito Studio — email template registry + rendering tests
//
// Audit finding 1 (2026-11-09 source review): the founding
// application templates exist as files under src/emails/ and the
// Worker enqueues both, but they were never imported into
// REPO_EMAIL_TEMPLATES. With KV empty, processEmailMessage fell
// back to a one-line "<p>{subject}</p>" body — the owner
// notification carried none of the application details and the
// applicant ack carried none of its content.
//
// These tests pin the contract:
//   1. Every template name referenced anywhere in src/ has a
//      bundled implementation in REPO_EMAIL_TEMPLATES, or is the
//      one documented exception (pipeline-digest.html, whose body
//      is composed in code and passed as job.html).
//   2. Every file in src/emails/ is registered (no orphan files).
//   3. With KV empty, the founding notify renders the submitted
//      application details and the founding ack renders its
//      expected content — through the real processEmailMessage.
//   4. Applicant-controlled values are HTML-escaped in the output.
//
// No real email can be sent: fetch is stubbed for the whole file
// and any non-Resend URL throws.
// ============================================================
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { test } from 'node:test';
register('./html-loader.mjs', import.meta.url);
const { REPO_EMAIL_TEMPLATES, processEmailMessage, tiktokTrack } = await import('../src/lib/email.js');
const { sha256Hex } = await import('../src/lib/http.js');

const SRC = new URL('../src/', import.meta.url);

// ---- helpers -------------------------------------------------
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
    prepare: wrap,
    batch: async statements => {
      db.exec('BEGIN');
      try {
        const results = [];
        for (const s of statements) results.push(await s.run());
        db.exec('COMMIT');
        return results;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

// KV empty (get -> null), Resend captured by the fetch stub.
function environment(sent) {
  return {
    DB: database(),
    CONFIG: { get: async () => null, put: async () => {} },
    SITE_URL: 'https://example.test',
    RESEND_API_KEY: 'test-key-not-a-real-key',
    RESEND_FROM: 'hello@example.test',
    RESEND_FROM_NAME: 'Sofrito Studio',
  };
}

const realFetch = globalThis.fetch;
let captured = [];
let tiktokCalls = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.startsWith('https://api.resend.com/')) {
    captured.push({ url: u, body: JSON.parse(opts.body) });
    return new Response(JSON.stringify({ id: 'test-email-id' }), { status: 200 });
  }
  if (u.startsWith('https://business-api.tiktok.com/')) {
    tiktokCalls.push({ url: u, body: JSON.parse(opts.body) });
    return Response.json({ code: 0, message: 'OK' });
  }
  throw new Error(`test-email: unexpected fetch to ${u}`);
};
process.on('exit', () => { globalThis.fetch = realFetch; });

async function render(job) {
  captured = [];
  await processEmailMessage(environment(captured), job);
  assert.equal(captured.length, 1, 'exactly one Resend send captured');
  return captured[0].body;
}

// ---- 1) referenced names are all implemented ------------------
test('every template referenced in src/ is registered or the documented digest exception', () => {
  const referenced = new Set();
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.js')) {
        const text = readFileSync(p, 'utf8');
        for (const m of text.matchAll(/template:\s*'([\w.-]+\.html)'/g)) referenced.add(m[1]);
      }
    }
  };
  walk(new URL('../src/', import.meta.url).pathname);
  assert.ok(referenced.size >= 30, `expected at least 30 referenced templates, found ${referenced.size}`);
  const missing = [...referenced].filter(name => !(name in REPO_EMAIL_TEMPLATES));
  assert.deepEqual(missing, ['pipeline-digest.html'],
    `unregistered templates referenced: ${missing.join(', ')}`);
  // The one exception must stay honest: its call site composes the
  // body in code and passes it as job.html.
  const automations = readFileSync(new URL('../src/lib/automations.js', import.meta.url), 'utf8');
  assert.match(automations, /template: 'pipeline-digest\.html',[\s\S]{0,240}\bhtml,/,
    'pipeline-digest call site must pass a composed html body');
});

// ---- 2) no orphan template files ------------------------------
test('every file in src/emails/ is registered in REPO_EMAIL_TEMPLATES', () => {
  const files = readdirSync(new URL('../src/emails/', import.meta.url).pathname)
    .filter(f => f.endsWith('.html'));
  const orphans = files.filter(f => !(f in REPO_EMAIL_TEMPLATES));
  assert.deepEqual(orphans, [], `unregistered template files: ${orphans.join(', ')}`);
  assert.equal(Object.keys(REPO_EMAIL_TEMPLATES).length, files.length,
    'registry size must equal the number of bundled template files');
});

// ---- 3) founding emails render with KV empty ------------------
const APP = {
  id: 'founding_0123456789abcdef01234567',
  created_at: '2026-11-09T20:00:00.000Z',
  name: 'Maria Delgado',
  email: 'maria@delgados.example',
  phone: '(808) 555-0142',
  business_name: "Delgado's Kitchen",
  business_type: 'restaurant',
  showcase_link: 'https://instagram.com/delgados.kitchen',
  fit_reason: 'Family recipes, no website, forty years of regulars.',
};

test('founding owner notification renders the submitted application details (KV empty)', async () => {
  const body = await render({
    kind: 'email',
    to: 'owner@example.test',
    template: 'founding-application-notify.html',
    subject: `New founding application: ${APP.name} — ${APP.business_name}`,
    data: { app: APP },
    lead_id: APP.id,
  });
  assert.equal(body.to[0], 'owner@example.test');
  for (const expected of [APP.name, APP.email, APP.phone, APP.business_type,
    APP.showcase_link, APP.fit_reason, APP.created_at]) {
    assert.ok(body.html.includes(expected), `notify html must include ${JSON.stringify(expected)}`);
  }
  // The business name contains an apostrophe: it must arrive escaped,
  // and the body must not be the subject-only fallback.
  assert.ok(body.html.includes('Delgado&#39;s Kitchen'), 'apostrophe must be HTML-escaped');
  assert.notEqual(body.html.trim(), `<p>${body.subject}</p>`, 'body must not be the fallback paragraph');
});

test('founding applicant ack renders its expected content (KV empty)', async () => {
  const body = await render({
    kind: 'email',
    to: APP.email,
    template: 'founding-application-ack.html',
    subject: 'We got your founding application — Sofrito Studio',
    data: { name: APP.name },
    lead_id: APP.id,
  });
  assert.ok(body.html.includes(`Hi ${APP.name}, we got your application`));
  assert.ok(body.html.includes('10 founding spots'));
  assert.ok(body.html.includes('within two business days'));
  assert.notEqual(body.html.trim(), `<p>${body.subject}</p>`, 'body must not be the fallback paragraph');
});

// ---- 4) applicant-controlled values stay escaped --------------
test('applicant-controlled values are HTML-escaped in the founding notify', async () => {
  const hostile = { ...APP, name: '<img src=x onerror=alert(1)>', fit_reason: '<script>alert(2)</script>' };
  const body = await render({
    kind: 'email',
    to: 'owner@example.test',
    template: 'founding-application-notify.html',
    subject: 'New founding application',
    data: { app: hostile },
    lead_id: APP.id,
  });
  assert.ok(!body.html.includes('<img src=x onerror'), 'raw injected img tag must not appear');
  assert.ok(!body.html.includes('<script>alert(2)</script>'), 'raw injected script must not appear');
  assert.ok(body.html.includes('&lt;img src=x onerror=alert(1)&gt;'), 'value must appear escaped');
  assert.ok(body.html.includes('&lt;script&gt;alert(2)&lt;/script&gt;'), 'value must appear escaped');
});

// ---- 5) TikTok payload contract (audit step 4) -----------------
// A hard-coded test_event_code ('TEST95993') shipped in every
// production payload. The field is now environment-controlled and
// omitted by default; user identifiers stay SHA-256 hashed with
// the documented normalization (email trimmed + lowercased,
// phone digits-only).
test('tiktokTrack omits test_event_code by default and hashes user identifiers', async () => {
  tiktokCalls = [];
  const env = { TIKTOK_EVENTS_TOKEN: 'test-token' };
  await tiktokTrack(env, {
    event: 'Lead',
    eventId: 'lead-test-1',
    user: { email: '  Maria@Example.COM ', phone_number: '(808) 555-0142' },
    contents: [{ content_id: 'general-enquiry', content_type: 'product' }],
    value: 0,
    currency: 'USD',
  });
  assert.equal(tiktokCalls.length, 1);
  const evt = tiktokCalls[0].body.data[0];
  assert.ok(!('test_event_code' in evt), 'production payload must not carry a test_event_code');
  assert.equal(evt.user.email, await sha256Hex('maria@example.com'));
  assert.equal(evt.user.phone_number, await sha256Hex('8085550142'));
});

test('tiktokTrack includes test_event_code only when the environment sets it', async () => {
  tiktokCalls = [];
  const env = { TIKTOK_EVENTS_TOKEN: 'test-token', TIKTOK_TEST_EVENT_CODE: 'TEST00000' };
  await tiktokTrack(env, {
    event: 'Lead',
    eventId: 'lead-test-2',
    user: { email: 'a@example.test' },
    contents: [],
    value: 0,
    currency: 'USD',
  });
  assert.equal(tiktokCalls.length, 1);
  assert.equal(tiktokCalls[0].body.data[0].test_event_code, 'TEST00000');
});
