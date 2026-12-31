import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
register('./html-loader.mjs', import.meta.url);
const { default: worker } = await import('../src/worker.js');
const { readJson, readWebhookText, hmacSha256 } = await import('../src/lib/http.js');
const { handleStripeWebhook, createAndSendStripeInvoice, handleInvoiceTrigger } = await import('../src/lib/billing.js');
const { handleCalendlyWebhook } = await import('../src/lib/booking.js');
const { handleUnbilledFinalSweep, weeklyDigest } = await import('../src/lib/automations.js');
const { persistPaymentEmails, dispatchEmailOutbox } = await import('../src/lib/outbox.js');
const { processEmailMessage, tiktokTrack, updateLeadPaidState, resolveSessionCreditCents } = await import('../src/lib/email.js');
// post-scheduler is a PC-side sibling project (../../post-scheduler), NOT part
// of this repo. Load it guarded: where the folder exists (the studio PC) the
// full suite runs unchanged; where it is absent (a clean CI checkout) the two
// scheduler tests below skip LOUDLY and everything else still runs. Before
// this guard, the bare import crashed the whole file on any clean checkout,
// so CI was red on every run and the red meant nothing.
let scheduler = null, publishDue = null, publicationsSql = null;
try {
  ({ default: scheduler, publishDue } = await import('../../post-scheduler/src/scheduler.js'));
  publicationsSql = readFileSync(new URL('../../post-scheduler/migrations/0001_publications.sql', import.meta.url), 'utf8');
} catch { /* absence is handled by the loud skip below */ }
const SCHEDULER_SKIP = scheduler ? false
  : 'post-scheduler sibling folder (../../post-scheduler) not present on this machine — scheduler tests run in full where it exists (studio PC)';
if (!scheduler) console.warn('WARNING test-runtime: ../../post-scheduler NOT FOUND — the 2 scheduler tests in this file will be SKIPPED in this run. They run in full on machines that have the folder (studio PC).');

function database() {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(file, dir), 'utf8'));
  if (publicationsSql) db.exec(publicationsSql);
  const wrap = (sql, args = []) => ({
    bind: (...values) => wrap(sql, values),
    first: async () => db.prepare(sql).get(...args) || null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: db.prepare(sql).run(...args).changes } }),
  });
  return { raw: db, prepare: wrap, batch: async statements => {
    db.exec('BEGIN');
    try { const results = []; for (const statement of statements) results.push(await statement.run()); db.exec('COMMIT'); return results; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  } };
}
function environment() {
  const DB = database(); const queued = []; const tasks = [];
  return { DB, queued, tasks, CONFIG: { get: async () => null, put: async () => {} },
    EMAIL_QUEUE: { send: async job => queued.push(job) }, SITE_URL: 'https://example.test',
    WEBHOOK_QUEUE: { send: async () => {} },
    RESEND_API_KEY: 'synthetic', RESEND_FROM: 'test@example.test', NOTIFICATION_EMAIL: 'owner@example.test',
    TURNSTILE_SECRET_KEY: 'synthetic',
    ctx: { waitUntil: promise => tasks.push(promise) },
  };
}
// Turnstile verification runs against a mocked siteverify endpoint:
// success with the harness hostname (SITE_URL is example.test). Any
// other fetch in a test that installs this mock is a bug — the
// assertion on the URL makes it loud.
function mockSiteverify(t) {
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(String(url), 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    return Response.json({ success: true, hostname: 'example.test' });
  });
}
async function signed(body, type = 'stripe') {
  const ts = String(Math.floor(Date.now() / 1000)); const raw = JSON.stringify(body);
  const sig = await hmacSha256('synthetic', `${ts}.${raw}`);
  return new Request('https://example.test/api/hook', { method: 'POST', body: raw,
    headers: { [type === 'stripe' ? 'stripe-signature' : 'calendly-webhook-signature']: `t=${ts},v1=${sig}` } });
}

 test('migrations and signed webhook entry points work; test events cannot mutate data', async () => {
  const env = environment();
  let response = await handleStripeWebhook(await signed({ type: 'checkout.session.expired', livemode: false, data: { object: { id: 'synthetic' } } }), { ...env, STRIPE_WEBHOOK_SECRET: 'synthetic' }, env.ctx);
  assert.equal(response.status, 200); assert.equal((await response.json()).reason, 'test_mode');
  response = await handleStripeWebhook(await signed({ type: 'unhandled', livemode: true, data: { object: {} } }), { ...env, STRIPE_WEBHOOK_SECRET: 'synthetic' }, env.ctx);
  assert.equal(response.status, 200);
  response = await handleCalendlyWebhook(await signed({ event: 'unhandled' }, 'calendly'), { ...env, CALENDLY_WEBHOOK_SIGNING_KEY: 'synthetic' }, env.ctx);
  assert.equal(response.status, 200);
  response = await worker.fetch(new Request('https://example.test/api/lead', { method: 'POST', body: '{' }), env, env.ctx);
  assert.equal(response.status, 400);
  response = await handleStripeWebhook(new Request('https://example.test', { method: 'POST', body: '{}', headers: { 'stripe-signature': 't=123' } }), { ...env, STRIPE_WEBHOOK_SECRET: 'synthetic' }, env.ctx);
  assert.equal(response.status, 400);
 });

test('stream limits count UTF-8 bytes and cancel oversized bodies', async () => {
  await assert.rejects(readJson(new Request('https://example.test', { method: 'POST', body: JSON.stringify({ text: 'é'.repeat(150000) }) })), { status: 413 });
  let cancelled = false;
  const stream = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(600000)); }, cancel() { cancelled = true; } });
  await assert.rejects(readWebhookText(new Request('https://example.test', { method: 'POST', body: stream, duplex: 'half' })), { status: 413 });
  assert.equal(cancelled, true);
  assert.deepEqual(await readJson(new Request('https://example.test', { method: 'POST', body: '{"text":"é"}' })), { text: 'é' });
});

test('qualifying automation and TikTok tracking resolve their dependencies', async t => {
  const env = environment();
  env.DB.raw.exec("INSERT INTO leads(id,created_at,name,email,status,paid_at) VALUES('lead','2020-01-01','Synthetic','test@example.test','paid',1)");
  await handleUnbilledFinalSweep(env);
  assert.equal(env.queued.length, 1);
  let called = false;
  t.mock.method(globalThis, 'fetch', async () => { called = true; return Response.json({}); });
  await tiktokTrack({ TIKTOK_EVENTS_TOKEN: 'synthetic' }, { user: { email: 'test@example.test' } });
  assert.equal(called, true);
});

test('TikTok test_event_code is env-gated: absent by default, present only when configured', async t => {
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => { bodies.push(JSON.parse(init.body)); return Response.json({}); });
  await tiktokTrack({ TIKTOK_EVENTS_TOKEN: 'synthetic' }, { user: { email: 'test@example.test' } });
  assert.equal('test_event_code' in bodies[0].data[0], false);
  await tiktokTrack({ TIKTOK_EVENTS_TOKEN: 'synthetic', TIKTOK_TEST_EVENT_CODE: 'TEST-SYNTHETIC' }, { user: { email: 'test@example.test' } });
  assert.equal(bodies[1].data[0].test_event_code, 'TEST-SYNTHETIC');
});

test('pipeline digest abandoned-checkout count is 7d-windowed and excludes internal/test leads', async t => {
  const env = environment();
  env.RESEND_API_KEY = 'synthetic';
  env.NOTIFICATION_EMAIL = 'owner@example.test';
  const now = Math.floor(Date.now() / 1000);
  const seed = (id, email, startedAgo) => env.DB.raw.exec(
    `INSERT INTO leads(id,created_at,name,email,status,checkout_started_at) VALUES('${id}','2026-01-01','Synthetic','${email}','new',${now - startedAgo})`);
  seed('genuine-recent', 'prospect@realbusiness.test', 3 * 3600); // counted
  seed('internal-recent', 'joshortiz56@gmail.com', 3 * 3600); // excluded: internal
  seed('test-recent', 'qa-test@example.com', 3 * 3600); // excluded: test domain
  seed('genuine-old', 'old@realbusiness.test', 30 * 86400); // excluded: outside 7d
  let html = '';
  t.mock.method(globalThis, 'fetch', async (url, init) => { html = JSON.parse(init.body).html; return Response.json({ id: 'synthetic' }); });
  await weeklyDigest(env);
  assert.match(html, /Abandoned checkouts \(7d, excl\. internal\/test\):<\/strong> 1<\/p>/);
});

test('invoice retry resumes saved invoice and does not duplicate its line', async t => {
  let savedId; let hasLine = false; let lineCalls = 0; let fail = true; let status = 'draft';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname; calls.push([path, init.headers['Idempotency-Key']]);
    let data;
    if (path === '/v1/customers') data = { data: [{ id: 'cus_test' }] };
    else if (path === '/v1/invoices' || path === '/v1/invoices/in_test') data = { id: 'in_test', customer: 'cus_test', status };
    else if (path.endsWith('/lines')) data = { data: hasLine ? [{ metadata: { sofrito_line: 'invoice-test' } }] : [], has_more: false };
    else if (path === '/v1/invoiceitems') { hasLine = true; lineCalls++; data = { id: 'ii_test' }; }
    else if (path.endsWith('/finalize')) {
      if (fail) { fail = false; throw new Error('synthetic timeout'); }
      status = 'open'; data = { id: 'in_test', status };
    } else if (path.endsWith('/send_invoice')) data = { id: 'in_test', status: 'open' };
    else throw new Error('Unexpected mock request');
    return Response.json(data);
  });
  const args = { customerEmail: 'test@example.test', customerName: 'Test', description: 'Test', meta: {},
    line: { amountCents: 59700, description: 'Test' }, idempotencyKey: 'invoice-test', onCreated: async id => { savedId = id; } };
  await assert.rejects(createAndSendStripeInvoice({ STRIPE_API_KEY: 'synthetic' }, args), /timeout/);
  assert.equal(savedId, 'in_test');
  await createAndSendStripeInvoice({ STRIPE_API_KEY: 'synthetic' }, { ...args, invoiceId: savedId });
  assert.equal(lineCalls, 1);
  assert.equal(calls.filter(([path]) => path === '/v1/invoices').length, 1);
  assert.ok(calls.find(([path, key]) => path === '/v1/invoiceitems' && key === 'invoice-test:line'));
});

test('refund affects only the matching current payment, never another same-email purchase', async () => {
  const env = environment();
  env.DB.raw.exec("INSERT INTO leads(id,created_at,name,email,status) VALUES('a','2020','A','same@example.test','paid'),('b','2020','B','same@example.test','paid')");
  await updateLeadPaidState(env, 'a', 1, 40000, 'pi_old');
  await updateLeadPaidState(env, 'b', 2, 40000, 'pi_new');
  const event = { id: 'evt_refund', created: 1, type: 'charge.refunded', livemode: true, data: { object: {
    payment_intent: 'pi_old', amount: 40000, amount_refunded: 40000, currency: 'usd', receipt_email: 'same@example.test', refunds: { data: [{ id: 're_test', amount: 40000 }] },
  } } };
  const response = await handleStripeWebhook(await signed(event), { ...env, STRIPE_WEBHOOK_SECRET: 'synthetic' }, env.ctx);
  assert.equal(response.status, 200); await Promise.all(env.tasks);
  assert.equal(env.DB.raw.prepare("SELECT status FROM leads WHERE id='a'").get().status, 'refunded');
  assert.equal(env.DB.raw.prepare("SELECT status FROM leads WHERE id='b'").get().status, 'paid');
  await updateLeadPaidState(env, 'a', 1, 40000, 'pi_old');
  assert.equal(env.DB.raw.prepare("SELECT status FROM leads WHERE id='a'").get().status, 'refunded');
  await updateLeadPaidState(env, 'b', 1, 40000, 'pi_older');
  assert.equal(env.DB.raw.prepare("SELECT stripe_payment_intent_id FROM leads WHERE id='b'").get().stripe_payment_intent_id, 'pi_new');
});

test('outbox recovers partial dispatch with stable identities and suppresses sent redelivery', async t => {
  const env = environment();
  const jobs = ['receipt.html', 'booking-link.html'].map(template => ({ kind: 'email', template, subject: 'Test', to: 'test@example.test', data: {} }));
  await persistPaymentEmails(env, 'cs_test', jobs);
  let fail = true;
  env.EMAIL_QUEUE.send = async job => { if (job.template === 'booking-link.html' && fail) throw new Error('synthetic unavailable'); env.queued.push(job); };
  await dispatchEmailOutbox(env);
  assert.equal(env.queued.length, 1);
  await persistPaymentEmails(env, 'cs_test', jobs);
  fail = false; await dispatchEmailOutbox(env);
  assert.equal(env.queued.length, 2);
  assert.notEqual(env.queued[0].emails_sent_id, env.queued[1].emails_sent_id);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ id: 'email_test' }); });
  await processEmailMessage(env, env.queued[0]); await processEmailMessage(env, env.queued[0]);
  assert.equal(calls, 1);
});

test('scheduler rejects unauthorized requests, future dates and drafts; claims once under concurrency', { skip: SCHEDULER_SKIP }, async t => {
  const env = environment(); let calls = 0;
  const calendar = [
    { id: 'future', date: '2099-01-01', approved: true, status: 'pending', platform: 'twitter' },
    { id: 'draft', date: '2020-01-01', approved: false, status: 'pending', platform: 'twitter' },
  ];
  Object.assign(env, { SCHEDULER_KEY: 'synthetic', TWITTER_TOKEN: 'synthetic', POST_METRICS: { get: async () => JSON.stringify(calendar), put: async () => {} } });
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ data: { id: 'post_test' } }); });
  assert.equal((await scheduler.fetch(new Request('https://example.test/run'), env)).status, 401);
  assert.equal((await scheduler.fetch(new Request('https://example.test/run', { headers: { authorization: 'Bearer synthetic' } }), env)).status, 405);
  await publishDue(env); assert.equal(calls, 0);
  calendar.push({ id: 'due', date: '2020-01-01', approved: true, status: 'pending', platform: 'twitter', copy: 'Test' });
  await Promise.all([publishDue(env), publishDue(env)]); assert.equal(calls, 1);
  assert.equal(env.DB.raw.prepare("SELECT status FROM publications WHERE id='due'").get().status, 'sent');
});

test('scheduler retains claim after uncertain provider outcome', { skip: SCHEDULER_SKIP }, async t => {
  const env = environment(); let calls = 0;
  Object.assign(env, { TWITTER_TOKEN: 'synthetic', POST_METRICS: { get: async () => JSON.stringify([{ id: 'uncertain', date: '2020-01-01', approved: true, status: 'pending', platform: 'twitter' }]), put: async () => {} } });
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('synthetic timeout'); });
  assert.equal((await publishDue(env)).status, 502);
  await publishDue(env); assert.equal(calls, 1);
});


test('paid checkout handler persists both deliveries and safely replays the event', async () => {
  const env = environment();
  env.DB.raw.exec("INSERT INTO leads(id,created_at,name,email,status,stripe_session_id) VALUES('payer','2020','Test','test@example.test','new','cs_test')");
  const event = { id: 'evt_paid', created: 100, type: 'checkout.session.completed', livemode: true,
    data: { object: { id: 'cs_test', payment_intent: 'pi_test', payment_status: 'paid', amount_total: 40000,
      currency: 'usd', metadata: { lead_id: 'payer' } } } };
  const bindings = { ...env, STRIPE_WEBHOOK_SECRET: 'synthetic' };
  assert.equal((await handleStripeWebhook(await signed(event), bindings, env.ctx)).status, 200);
  await Promise.all(env.tasks);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM email_outbox').get().n, 2);
  assert.equal((await handleStripeWebhook(await signed(event), bindings, env.ctx)).status, 200);
  await Promise.all(env.tasks);
  assert.equal(env.queued.filter(job => job.template === 'receipt.html').length, 1);
  assert.equal(env.queued.filter(job => job.template === 'booking-link.html').length, 1);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM revenue').get().n, 1);
  assert.equal(env.DB.raw.prepare("SELECT paid_at FROM leads WHERE id='payer'").get().paid_at, 100);
});
test('CR1 blocker: legacy pending invoice reconciles via metadata instead of duplicating', async t => {
  let createCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname;
    let data;
    if (path === '/v1/invoices' && init.method === 'GET') {
      data = { data: [{ id: 'in_legacy', metadata: { invoice_id: 'legacy-123' }, customer: 'cus_test', status: 'open' }], has_more: false };
    } else if (path === '/v1/invoices') { createCalls++; data = { id: 'in_dupe', status: 'draft' }; }
    else throw new Error('Unexpected mock request: ' + path);
    return Response.json(data);
  });
  const found = await (await import('../src/lib/billing.js')).reconcileLegacyInvoice({ STRIPE_API_KEY: 'test' }, 'legacy-123');
  assert.equal(found, 'in_legacy');
  assert.equal(createCalls, 0);
});

test('CR2: sent delivery status is terminal, failure update cannot overwrite it', async () => {
  const env = environment();
  const { updateEmailTracking } = await import('../src/lib/email.js');
  env.DB.raw.exec(`INSERT INTO emails_sent(id,created_at,to_email,template,subject,status) VALUES('e1','2020','t@t','x','s','sent')`);
  env.DB.raw.exec(`INSERT INTO email_log(id,created_at,lead_id,type,status) VALUES('l1','2020','x','x','sent')`);
  await updateEmailTracking(env, { emails_sent_id: 'e1', email_log_id: 'l1', delivery_key: 'k' }, { ok: false, error: 'queue ack failed' });
  assert.equal(env.DB.raw.prepare(`SELECT status FROM emails_sent WHERE id='e1'`).get().status, 'sent');
  assert.equal(env.DB.raw.prepare(`SELECT status FROM email_log WHERE id='l1'`).get().status, 'sent');
});

test('CR3: resuming an already-paid invoice returns paid status', async t => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    const path = new URL(url).pathname;
    if (path === '/v1/invoices/in_paid') return Response.json({ id: 'in_paid', customer: 'cus_test', status: 'paid', number: 'INV-1', status_transitions: { paid_at: 1700000000 } });
    throw new Error('Unexpected mock request: ' + path);
  });
  const result = await createAndSendStripeInvoice({ STRIPE_API_KEY: 'test' },
    { customerEmail: 't@t', customerName: 'T',
      description: 'Test', meta: {}, line: { amountCents: 100, description: 'Test' },
      idempotencyKey: 'paid-test', invoiceId: 'in_paid' });
  assert.equal(result.status, 'paid');
  assert.ok(result.paidAt);
});

test('CR4: resuming an open invoice does not re-send', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname; calls.push(path);
    if (path === '/v1/invoices/in_open') return Response.json({ id: 'in_open', customer: 'cus_test', status: 'open', number: 'INV-2' });
    throw new Error('Unexpected mock request: ' + path);
  });
  const result = await createAndSendStripeInvoice({ STRIPE_API_KEY: 'test' },
    { customerEmail: 't@t', customerName: 'T',
      description: 'Test', meta: {}, line: { amountCents: 100, description: 'Test' },
      idempotencyKey: 'open-test', invoiceId: 'in_open' });
  assert.equal(result.status, 'open');
  assert.ok(!calls.some(p => p.endsWith('/send_invoice')), 'send_invoice must not be called on resumed open invoice');
});

test('CR5: ambiguous open resume returns reconciliation-required, not sent', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const path = new URL(url).pathname; calls.push(path);
    if (path === '/v1/invoices/in_ambig') return Response.json({ id: 'in_ambig', customer: 'cus_test', status: 'open', number: 'INV-3' });
    throw new Error('Unexpected mock request: ' + path);
  });
  const result = await createAndSendStripeInvoice({ STRIPE_API_KEY: 'test' },
    { customerEmail: 't@t', customerName: 'T', description: 'Test', meta: {},
      line: { amountCents: 100, description: 'Test' },
      idempotencyKey: 'ambig-test', invoiceId: 'in_ambig' });
  assert.equal(result.reconciliationRequired, true);
  assert.ok(!calls.some(p => p.endsWith('/send_invoice')));
});

test('CR6: v2 row with transient failure retries creation, never hits legacy path', async t => {
  const env = environment();
  env.DB.raw.exec(`INSERT INTO leads(id,created_at,name,email,status) VALUES('l1','2020','Lead','t@t.test','new')`);
  env.DB.raw.exec(`INSERT INTO projects(id,name,package_name,price_cents,status,lead_id) VALUES('p1','Proj','sprint',99700,'active','l1')`);
  env.DB.raw.exec(`INSERT INTO invoices(id,created_at,project_id,milestone,amount_cents,status,protocol_version) VALUES('inv-v2','2020','p1','session',40000,'pending','v2')`);
  let created = 0; let reconciled = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname; const method = init.method;
    if (path === '/v1/invoices' && method === 'GET') return Response.json({ data: [], has_more: false });
    if (path === '/v1/invoices/in_new') return Response.json({ id: 'in_new', customer: 'cus_1', status: 'draft' });
    if (path === '/v1/invoices' && method === 'POST') { created++; return Response.json({ id: 'in_new', customer: 'cus_1', status: 'draft' }); }
    if (path === '/v1/customers') return Response.json({ data: [{ id: 'cus_1' }] });
    if (path.endsWith('/lines')) return Response.json({ data: [], has_more: false });
    if (path === '/v1/invoiceitems') return Response.json({ id: 'ii_1' });
    if (path.endsWith('/finalize')) return Response.json({ id: 'in_new', status: 'open', number: 'INV-1' });
    if (path.endsWith('/send_invoice')) return Response.json({ id: 'in_new', status: 'open', number: 'INV-1', hosted_invoice_url: 'https://x' });
    throw new Error('Unexpected: ' + method + ' ' + path);
  });
  const req = new Request('https://example.test/api/invoice-trigger', { method: 'POST',
    body: JSON.stringify({ project_id: 'p1', milestone: 'session' }) });
  const res = await handleInvoiceTrigger(req, { ...env, STRIPE_API_KEY: 'test' }, env.ctx);
  await Promise.all(env.tasks);
  assert.ok(res.status === 200 || res.status === 201);
  const body = await res.json();
  assert.equal(body.stripe.ok, true, 'v2 retry must succeed, not throw legacy error');
  assert.equal(created, 1, 'must create exactly once via new protocol');
  assert.equal(env.DB.raw.prepare(`SELECT protocol_version FROM invoices WHERE id='inv-v2'`).get().protocol_version, 'v2');
});

test('CR7: paid resume persists Stripe paid_at to invoice row', async t => {
  const env = environment();
  env.DB.raw.exec(`INSERT INTO leads(id,created_at,name,email,status) VALUES('l1','2020','Lead','t@t.test','new')`);
  env.DB.raw.exec(`INSERT INTO projects(id,name,package_name,price_cents,status,lead_id) VALUES('p1','Proj','sprint',99700,'active','l1')`);
  env.DB.raw.exec(`INSERT INTO invoices(id,created_at,project_id,milestone,amount_cents,status,stripe_invoice_id,protocol_version) VALUES('inv-paid','2020','p1','session',40000,'pending','in_paid','v2')`);
  t.mock.method(globalThis, 'fetch', async (url) => {
    const path = new URL(url).pathname;
    if (path === '/v1/invoices/in_paid') return Response.json({ id: 'in_paid', customer: 'cus_1', status: 'paid', number: 'INV-1',
      status_transitions: { paid_at: 1700000000 }, hosted_invoice_url: 'https://x' });
    throw new Error('Unexpected: ' + path);
  });
  const req = new Request('https://example.test/api/invoice-trigger', { method: 'POST',
    body: JSON.stringify({ project_id: 'p1', milestone: 'session' }) });
  const res = await handleInvoiceTrigger(req, { ...env, STRIPE_API_KEY: 'test' }, env.ctx);
  await Promise.all(env.tasks);
  assert.ok(res.status === 200 || res.status === 201);
  const row = env.DB.raw.prepare(`SELECT status, paid_at FROM invoices WHERE id='inv-paid'`).get();
  assert.equal(row.status, 'paid');
  assert.ok(row.paid_at, 'paid_at must be persisted');
  assert.ok(row.paid_at.includes('2023'), 'paid_at must be Stripe timestamp (1700000000 = Nov 2023), not now');
});

test('CR8: retry with conflicting honor_expired_credit is rejected, amount locked', async t => {
  const env = environment();
  env.DB.raw.exec(`INSERT INTO leads(id,created_at,name,email,status,paid_at,paid_amount_cents) VALUES('l1','2020','Lead','t@t.test','paid',1,40000)`);
  env.DB.raw.exec(`INSERT INTO projects(id,name,package_name,price_cents,status,lead_id) VALUES('p1','Proj','sprint',99700,'active','l1')`);
  env.DB.raw.exec(`INSERT INTO invoices(id,created_at,project_id,milestone,amount_cents,status,protocol_version) VALUES('inv-lock','2020','p1','final',99700,'pending','v2')`);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Stripe must not be called on conflicting retry'); });
  const req = new Request('https://example.test/api/invoice-trigger', { method: 'POST',
    body: JSON.stringify({ project_id: 'p1', milestone: 'final', honor_expired_credit: 'true' }) });
  const res = await handleInvoiceTrigger(req, { ...env, STRIPE_API_KEY: 'test' }, env.ctx);
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.ok(body.error.includes('amount locked'), 'must explain the amount is locked');
  assert.ok(body.error.includes('997.00'), 'must cite the canonical amount');
});

function postContact(env, body) {
  const request = new Request('https://example.test/api/contact', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return worker.fetch(request, env, env.ctx);
}

const quizRequest = {
  source: 'front-door-check-standalone', submit_key: '86b79048-03b1-4844-8457-07f757547944',
  name: 'Fixture', email: 'fixture@example.test', business_name: 'Test Kitchen', message: 'Five synthetic answers',
  turnstile_token: 'synthetic-token',
};

test('concurrent quiz submissions persist one lead and publish one confirmation and CRM event', async t => {
  mockSiteverify(t);
  const env = environment();
  const hooks = [];
  env.WEBHOOK_QUEUE.send = async job => hooks.push(job);
  const responses = await Promise.all([postContact(env, quizRequest), postContact(env, quizRequest)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 201]);
  const receipts = await Promise.all(responses.map(r => r.json()));
  assert.equal(receipts[0].id, receipts[1].id);
  assert.equal(receipts.filter(r => r.duplicate).length, 1);
  const row = env.DB.raw.prepare('SELECT * FROM leads').get();
  assert.equal(row.id, receipts[0].id);
  assert.equal(row.message, quizRequest.message);
  assert.equal(row.email, quizRequest.email);
  assert.equal(row.source, quizRequest.source);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM leads').get().n, 1);
  await Promise.all(env.tasks);
  // Customer ack + owner notification (the S-3 notify added alongside the
  // quiz routing): exactly two queued emails for one persisted lead.
  assert.equal(env.queued.length, 2);
  assert.equal(env.queued.filter(j => j.template === 'new-lead-notify.html').length, 1);
  assert.equal(env.queued.filter(j => j.template === 'form-confirm.html').length, 1);
  assert.equal(hooks.length, 1);
  // A retry after a lost receipt must still work inside the cooldown.
  env.CONFIG.get = async key => key.startsWith('rl:contact:') ? 'sent' : null;
  assert.equal((await postContact(env, quizRequest)).status, 200);
  assert.equal((await postContact(env, { ...quizRequest, name: 'Other' })).status, 409);
  assert.equal((await postContact(env, { ...quizRequest, submit_key: crypto.randomUUID() })).status, 429);
});

test('contact submissions notify the owner; test-mode quiz leads stay silent', async t => {
  mockSiteverify(t);
  const env = environment();
  env.NOTIFICATION_EMAIL = 'owner@example.test';
  const res = await postContact(env, {
    name: 'Fixture Contact', email: 'contact@example.test', business_name: 'Fixture Kitchen',
    message: 'A perfectly ordinary enquiry about a website.', turnstile_token: 'synthetic-token',
  });
  assert.equal(res.status, 201);
  const { id } = await res.json();
  await Promise.all(env.tasks);
  const notify = env.queued.filter(j => j.template === 'new-lead-notify.html');
  assert.equal(notify.length, 1);
  assert.equal(notify[0].to, 'owner@example.test');
  assert.equal(notify[0].lead_id, id);
  assert.equal(env.queued.filter(j => j.template === 'form-confirm.html' && j.to === 'contact@example.test').length, 1);
  // A test-mode standalone lead persists flagged as a test and sends nothing.
  const queuedBefore = env.queued.length;
  const testRes = await postContact(env, { ...quizRequest, test_mode: true, email: 'testlead@example.test' });
  assert.equal(testRes.status, 201);
  await Promise.all(env.tasks);
  assert.equal(env.queued.length, queuedBefore);
});

test('contact intake requires Turnstile for new submissions and rejects unkeyed standalone submissions', async t => {
  mockSiteverify(t);
  const env = environment();
  assert.equal((await postContact(env, { ...quizRequest, submit_key: undefined })).status, 422);
  // The pre-Turnstile contract let a tokenless 'front-door-check' post
  // through (the old pinned legacy-caller test). That contract is
  // retired deliberately — the homepage form now carries a widget,
  // and a tokenless post is indistinguishable from the amplification
  // traffic the gate exists to stop. A token-carrying post on the
  // legacy source still lands exactly as before.
  const tokenless = await postContact(env, { ...quizRequest, source: 'front-door-check', submit_key: undefined, turnstile_token: undefined });
  assert.equal(tokenless.status, 422);
  const legacy = await postContact(env, { ...quizRequest, source: 'front-door-check', submit_key: undefined });
  assert.equal(legacy.status, 201);
  assert.equal(env.DB.raw.prepare('SELECT source FROM leads').get().source, 'front-door-check');
  await Promise.all(env.tasks);
});

test('intake notifications persist to the outbox and recover when a queue send fails', async t => {
  mockSiteverify(t);
  const env = environment();
  let failNotify = true;
  env.EMAIL_QUEUE.send = async job => {
    if (failNotify && job.template === 'new-lead-notify.html') throw new Error('synthetic queue outage');
    env.queued.push(job);
  };
  const res = await postContact(env, {
    name: 'Outbox Fixture', email: 'outbox@example.test', business_name: 'Outbox Kitchen',
    message: 'A synthetic enquiry that exercises durable intake delivery.', turnstile_token: 'synthetic-token',
  });
  assert.equal(res.status, 201);
  await Promise.all(env.tasks);
  // The confirmation dispatched; the owner notification's queue send
  // failed, so its outbox row stays pending for the sweep instead of
  // the job dying in the queue tier.
  assert.equal(env.queued.filter(j => j.template === 'form-confirm.html').length, 1);
  assert.equal(env.queued.filter(j => j.template === 'new-lead-notify.html').length, 0);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM email_outbox WHERE dispatched_at IS NULL').get().n, 1);
  failNotify = false;
  await dispatchEmailOutbox(env);
  assert.equal(env.queued.filter(j => j.template === 'new-lead-notify.html').length, 1);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM email_outbox WHERE dispatched_at IS NULL').get().n, 0);
});

function postFounding(env, body) {
  const request = new Request('https://example.test/api/founding-application', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return worker.fetch(request, env, env.ctx);
}

test('founding application mails through the outbox and a reapplication preserves stored notes', async t => {
  mockSiteverify(t);
  const env = environment();
  const application = {
    name: 'Fixture Founder', email: 'founder@example.test', phone: '', business_name: 'Fixture Kitchen',
    business_type: '', showcase_link: 'https://fixture.example.test', fit_reason: 'Synthetic fit',
    message: 'First note', turnstile_token: 'synthetic-token',
  };
  const first = await postFounding(env, application);
  assert.equal(first.status, 201);
  const { id } = await first.json();
  await Promise.all(env.tasks);
  assert.equal(env.queued.filter(j => j.template === 'founding-application-notify.html').length, 1);
  assert.equal(env.queued.filter(j => j.template === 'founding-application-ack.html').length, 1);
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM email_outbox').get().n, 2);
  const notesBefore = env.DB.raw.prepare('SELECT notes FROM leads WHERE id = ?').get(id).notes;
  assert.match(notesBefore, /Showcase: https:\/\/fixture\.example\.test/);
  // The founder records CRM notes on the application.
  env.DB.raw.prepare('UPDATE leads SET notes = ? WHERE id = ?').run('Founder note: called, warm intro.', id);
  const again = await postFounding(env, { ...application, showcase_link: 'https://new.example.test', message: 'Second note' });
  assert.equal(again.status, 200);
  assert.equal((await again.json()).duplicate, true);
  const notesAfter = env.DB.raw.prepare('SELECT notes FROM leads WHERE id = ?').get(id).notes;
  assert.match(notesAfter, /Founder note: called, warm intro\./);
  assert.match(notesAfter, /--- Reapplication \d{4}-\d{2}-\d{2} ---/);
  assert.match(notesAfter, /Showcase: https:\/\/new\.example\.test/);
  assert.match(notesAfter, /Anything else: Second note/);
  // A reapplication sends no new mail.
  await Promise.all(env.tasks);
  assert.equal(env.queued.filter(j => j.template === 'founding-application-notify.html').length, 1);
  assert.equal(env.queued.filter(j => j.template === 'founding-application-ack.html').length, 1);
});

function quizPage(fetch, search = '?test=1') {
  const html = readFileSync(new URL('../public/quiz.html', import.meta.url), 'utf8');
  const nodes = new Map();
  for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) {
    nodes.set(id, { value: '', children: [], appendChild(child) { this.children.push(child); } });
  }
  const document = {
    readyState: 'loading', addEventListener() {}, createElement: () => ({}),
    getElementById: id => nodes.get(id),
    head: { appendChild() { throw new Error('Unexpected production collector'); } },
  };
  const window = { location: { search, hostname: 'qa.invalid' } };
  // Synthetic Turnstile: render "solves" immediately and reset
  // re-solves, mirroring a managed widget. The worker side verifies
  // the token against the mocked siteverify endpoint.
  let tsCallback = null;
  window.turnstile = {
    render: (selector, opts) => { tsCallback = opts.callback; tsCallback('synthetic-token'); return 0; },
    reset: () => { if (tsCallback) tsCallback('synthetic-token'); },
    getResponse: () => 'synthetic-token',
  };
  const context = { window, location: window.location, document, URLSearchParams, crypto, fetch };
  runInNewContext(readFileSync(new URL('../public/js/instrument.js', import.meta.url), 'utf8'), context);
  const inline = [...html.matchAll(/<script>([\s\S]+?)<\/script>/g)].map(m => m[1]).find(s => s.includes('var QUESTIONS'));
  runInNewContext(inline, context);
  // The helper fills the result form directly, so fire the lazy widget
  // render the result screen would have triggered.
  context.renderQuizTurnstile();
  nodes.get('f-name').value = quizRequest.name;
  nodes.get('f-biz').value = quizRequest.business_name;
  nodes.get('f-email').value = quizRequest.email;
  context.picked.push(...context.QUESTIONS.map(q => q.a[0][0]));
  context.total = 10;
  return { nodes, window, submit: () => nodes.get('quiz-request').onsubmit({ preventDefault() {} }) };
}

test('quiz retains answers across storage failure and lost receipt, confirming only one persisted lead', async t => {
  mockSiteverify(t);
  const env = environment();
  let tries = 0;
  const keys = new Set();
  const page = quizPage(async (url, init) => {
    assert.equal(url, '/api/contact');
    const body = JSON.parse(init.body);
    keys.add(body.submit_key);
    const response = await postContact(env, body);
    if (++tries === 2) {
      assert.equal(response.status, 201);
      throw new Error('lost receipt');
    }
    return response;
  });
  env.DB.raw.exec("CREATE TRIGGER unavailable BEFORE INSERT ON leads BEGIN SELECT RAISE(ABORT, 'synthetic storage failure'); END");
  await page.submit();
  assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM leads').get().n, 0);
  assert.equal(page.nodes.get('btn-send').disabled, false);
  assert.deepEqual(Array.from(page.window.__sofritoEvents), []);
  env.DB.raw.exec('DROP TRIGGER unavailable');
  await Promise.all([page.submit(), page.submit()]);
  assert.equal(tries, 2);
  assert.equal(page.nodes.get('btn-send').disabled, false);
  assert.equal(page.nodes.get('f-email').value, quizRequest.email);
  assert.deepEqual(Array.from(page.window.__sofritoEvents), []);
  await page.submit();
  await page.submit();
  assert.equal(tries, 3);
  assert.equal(keys.size, 1);
  assert.equal(page.nodes.get('btn-send').disabled, true);
  assert.equal(page.nodes.get('send-status').textContent, 'Test request recorded.');
  const rows = env.DB.raw.prepare('SELECT status,source,message FROM leads').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'test');
  assert.equal(rows[0].source, quizRequest.source + '-test');
  assert.match(rows[0].message, /Score: 10 of 10/);
  assert.match(rows[0].message, /5\..*\n   -> This month/);
  assert.equal(JSON.stringify(page.window.__sofritoEvents), '[{"name":"quiz_lead_accepted","data":{}}]');
  await Promise.all(env.tasks);
  assert.equal(env.queued.length, 0);
});

test('a successful HTTP status without a persisted quiz receipt keeps the form retryable', async () => {
  for (const response of [
    Response.json({ok: true}, { status: 201 }),
    Response.json({ok: true, id: 'some-id'}, { status: 202 }),
    new Response('<html>OK</html>'),
  ]) {
    const page = quizPage(async () => response);
    await page.submit();
    assert.equal(page.nodes.get('btn-send').disabled, false);
    assert.deepEqual(Array.from(page.window.__sofritoEvents), []);
  }
});

test('the published /quiz path serves the standalone quiz for GET and HEAD', async () => {
  const env = environment();
  const paths = [];
  env.ASSETS = { fetch: async req => {
    const path = new URL(req.url).pathname;
    paths.push(path);
    return new Response(null, { status: path === '/quiz.html' ? 200 : 404 });
  } };
  for (const method of ['GET', 'HEAD']) {
    const response = await worker.fetch(new Request('https://example.test/quiz?test=1', { method }), env, env.ctx);
    assert.equal(response.status, 200);
  }
  assert.deepEqual(paths, ['/quiz.html', '/quiz.html']);
});

test('standalone quiz analytics drop submitted fields and isolate marked QA traffic', () => {
  for (const search of ['', '?test=1']) {
    const page = quizPage(undefined, search);
    const sent = [];
    page.window.umami = { track(name, data) { sent.push({name, data}); } };
    page.window.sofritoTrack('quiz_lead_accepted', quizRequest);
    const expected = '[{"name":"quiz_lead_accepted","data":{}}]';
    if (search) {
      assert.equal(JSON.stringify(sent), '[]');
      assert.equal(JSON.stringify(page.window.__sofritoEvents), expected);
    } else {
      assert.equal(JSON.stringify(sent), expected);
    }
  }
});

test('email tracking pairs the log id; the stale-queued sweep surfaces stuck rows as their own failure class', async () => {
  const { trackEmailQueued, sweepStaleQueuedEmails } = await import('../src/lib/email.js');
  const env = environment();
  // Pairing: a newly tracked job carries its email_log id in the sent row's metadata.
  const tracked = await trackEmailQueued(env, {
    kind: 'email', to: 'pair@example.test', template: 'form-confirm.html', subject: 'Pairing', lead_id: 'lead-pair',
  });
  const sentRow = env.DB.raw.prepare('SELECT metadata FROM emails_sent WHERE id = ?').get(tracked.emails_sent_id);
  assert.equal(JSON.parse(sentRow.metadata).email_log_id, tracked.email_log_id);
  // A row stuck at queued for 7 hours is swept; a fresh one is untouched.
  const staleAt = new Date(Date.now() - 7 * 3600 * 1000).toISOString();
  env.DB.raw.prepare(`INSERT INTO emails_sent (id, created_at, to_email, template, subject, status, metadata) VALUES ('stale-1', ?, 'stuck@example.test', 'welcome-1.html', 'Stuck', 'queued', ?)`).run(staleAt, JSON.stringify({ email_log_id: 'stale-log-1' }));
  env.DB.raw.prepare(`INSERT INTO email_log (id, created_at, lead_id, type, status) VALUES ('stale-log-1', ?, 'lead-stuck', 'welcome-1.html', 'queued')`).run(staleAt);
  const swept = await sweepStaleQueuedEmails(env);
  assert.equal(swept, 1);
  assert.equal(env.DB.raw.prepare(`SELECT status FROM emails_sent WHERE id = 'stale-1'`).get().status, 'failed');
  const logRow = env.DB.raw.prepare(`SELECT status, error FROM email_log WHERE id = 'stale-log-1'`).get();
  assert.equal(logRow.status, 'failed');
  assert.equal(logRow.error, 'stuck_queued');
  assert.equal(env.DB.raw.prepare('SELECT status FROM emails_sent WHERE id = ?').get(tracked.emails_sent_id).status, 'queued');
});

// ------------------------------------------------------------
// GPT acceptance finding (a): the D1 contact counter's failure
// posture is graceful degradation BY DESIGN — the KV cap still
// applies, submissions are never blocked by a counter outage,
// and the degradation is logged. Forced here by making the
// counter statement throw (the unmigrated-environment shape).
// ------------------------------------------------------------
test('contact IP limiter degrades to the KV counter when the D1 counter fails', async t => {
  mockSiteverify(t);
  const env = environment();
  const kv = new Map();
  env.CONFIG = {
    get: async key => (kv.has(key) ? kv.get(key) : null),
    put: async (key, value) => { kv.set(key, String(value)); },
  };
  const realPrepare = env.DB.prepare;
  env.DB = { ...env.DB, prepare: (sql, ...rest) => {
    if (String(sql).includes('rate_limit_counters')) throw new Error('no such table: rate_limit_counters');
    return realPrepare(sql, ...rest);
  } };
  const errors = [];
  const realError = console.error;
  console.error = (...args) => { errors.push(args.join(' ')); };
  const body = i => ({
    name: `Fallback ${i}`, email: `fallback-${i}@example.test`, business_name: 'Fallback Kitchen',
    message: 'A synthetic enquiry exercising the degraded limiter.', turnstile_token: 'synthetic-token',
  });
  try {
    for (let i = 0; i < 10; i++) {
      const res = await postContact(env, body(i));
      assert.equal(res.status, 201, `submission ${i + 1} must succeed via the KV fallback`);
      await Promise.all(env.tasks.splice(0));
    }
    const blocked = await postContact(env, body(10));
    assert.equal(blocked.status, 429, 'the fallback KV cap must still block the 11th submission');
    assert.equal(env.DB.raw.prepare('SELECT count(*) AS n FROM leads').get().n, 10);
    assert.ok(errors.some(line => line.includes('KV fallback')), 'the degradation must be logged loudly');
  } finally {
    console.error = realError;
  }
  // The outage left no bad state: with the counter store restored the
  // endpoint counts in D1 again from a fresh window.
  env.DB = { ...env.DB, prepare: realPrepare };
  const res = await postContact(env, {
    name: 'Recovered', email: 'recovered@example.test', business_name: 'Fallback Kitchen',
    message: 'A synthetic enquiry after the counter recovered.', turnstile_token: 'synthetic-token',
  });
  assert.equal(res.status, 201);
  assert.equal(env.DB.raw.prepare('SELECT count FROM rate_limit_counters').get().count, 1);
});

// ------------------------------------------------------------
// GPT acceptance finding (b): the session credit must track the
// money actually RETAINED. paid_amount_cents alone goes stale the
// moment a refund or dispute moves funds back out (migration
// 0023 basis, maintained by the refund/dispute handlers).
// ------------------------------------------------------------
async function creditFixture() {
  const env = environment();
  const paidAt = Math.floor(Date.now() / 1000);
  env.DB.raw.exec("INSERT INTO leads(id,created_at,name,email,status) VALUES('buyer','2020','Buyer','buyer@example.test','new')");
  env.DB.raw.exec("INSERT INTO projects(id,name,package_name,price_cents,status,lead_id) VALUES('proj','Proj','sprint',99700,'active','buyer')");
  await updateLeadPaidState(env, 'buyer', paidAt, 40000, 'pi_credit');
  return env;
}
async function triggerFinal(env) {
  const req = new Request('https://example.test/api/invoice-trigger', {
    method: 'POST', body: JSON.stringify({ project_id: 'proj', milestone: 'final' }),
  });
  const res = await handleInvoiceTrigger(req, env, env.ctx);
  await Promise.all(env.tasks.splice(0));
  return res;
}
function finalInvoiceCents(env) {
  return env.DB.raw.prepare("SELECT amount_cents FROM invoices WHERE project_id='proj' AND milestone='final'").get().amount_cents;
}
const refundEvent = (id, amountRefunded, refundId, refundAmount) => ({
  id, created: Math.floor(Date.now() / 1000), type: 'charge.refunded', livemode: true,
  data: { object: {
    id: 'ch_credit', payment_intent: 'pi_credit', amount: 40000, amount_refunded: amountRefunded,
    currency: 'usd', refunds: { data: [{ id: refundId, amount: refundAmount }] },
  } },
});
const disputeEvent = (id, type, status) => ({
  id, created: Math.floor(Date.now() / 1000), type, livemode: true,
  data: { object: {
    id: 'dp_credit', charge: { id: 'ch_credit', payment_intent: 'pi_credit' },
    amount: 40000, currency: 'usd', status, reason: 'general',
  } },
});
const webhookEnv = env => ({ ...env, STRIPE_WEBHOOK_SECRET: 'synthetic' });

test('credit basis: a fully refunded session payment yields no credit', async () => {
  const env = await creditFixture();
  assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 40000, ambiguous: false });
  const res = await handleStripeWebhook(await signed(refundEvent('evt_rf_full', 40000, 're_full', 40000)), webhookEnv(env), env.ctx);
  assert.equal(res.status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.equal(env.DB.raw.prepare("SELECT status FROM leads WHERE id='buyer'").get().status, 'refunded');
  assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 0, ambiguous: false });
  const trigger = await triggerFinal(env);
  assert.equal(trigger.status, 201, 'a refunded credit must not block the final invoice — the full price is simply due');
  assert.equal(finalInvoiceCents(env), 99700);
});

test('credit basis: a partial refund reduces the credit to the retained amount', async () => {
  const env = await creditFixture();
  const first = refundEvent('evt_rf_part1', 10000, 're_part1', 10000);
  assert.equal((await handleStripeWebhook(await signed(first), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.equal(env.DB.raw.prepare("SELECT status FROM leads WHERE id='buyer'").get().status, 'paid');
  assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 30000, ambiguous: false });
  // Redelivery of the same event must not subtract twice: the basis is
  // SET from the charge's cumulative amount_refunded.
  assert.equal((await handleStripeWebhook(await signed(first), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 30000, ambiguous: false });
  // A second partial refund moves the cumulative figure, not the delta.
  assert.equal((await handleStripeWebhook(await signed(refundEvent('evt_rf_part2', 25000, 're_part2', 15000)), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 15000, ambiguous: false });
  const trigger = await triggerFinal(env);
  assert.equal(trigger.status, 201);
  assert.equal(finalInvoiceCents(env), 99700 - 15000);
});

test('credit basis: an open dispute suspends the credit; closing won restores it', async () => {
  const env = await creditFixture();
  assert.equal((await handleStripeWebhook(await signed(disputeEvent('evt_dp_open', 'charge.dispute.created', 'needs_response')), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.equal(env.DB.raw.prepare("SELECT status FROM leads WHERE id='buyer'").get().status, 'disputed');
  const suspended = await resolveSessionCreditCents(env, 'buyer', true);
  assert.equal(suspended.cents, 0);
  assert.equal(suspended.ambiguous, true, 'an open dispute must take the ambiguous path — defer to founder reconciliation');
  assert.equal((await triggerFinal(env)).status, 409, 'the billing consumer must refuse while the funds are disputed');
  assert.equal((await handleStripeWebhook(await signed(disputeEvent('evt_dp_won', 'charge.dispute.closed', 'won')), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.equal(env.DB.raw.prepare("SELECT status FROM leads WHERE id='buyer'").get().status, 'paid');
  assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 40000, ambiguous: false });
  const trigger = await triggerFinal(env);
  assert.equal(trigger.status, 201);
  assert.equal(finalInvoiceCents(env), 59700);
});

test('credit basis: a dispute closed lost voids the credit like a refund', async () => {
  const env = await creditFixture();
  assert.equal((await handleStripeWebhook(await signed(disputeEvent('evt_dp_open2', 'charge.dispute.created', 'needs_response')), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.equal((await handleStripeWebhook(await signed(disputeEvent('evt_dp_lost', 'charge.dispute.closed', 'lost')), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.equal(env.DB.raw.prepare("SELECT status FROM leads WHERE id='buyer'").get().status, 'refunded');
  assert.equal(env.DB.raw.prepare("SELECT dispute_open FROM leads WHERE id='buyer'").get().dispute_open, 0);
  assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 0, ambiguous: false });
  const trigger = await triggerFinal(env);
  assert.equal(trigger.status, 201);
  assert.equal(finalInvoiceCents(env), 99700);
});

// ------------------------------------------------------------
// GPT residual findings (2026-12-17 06:17 HST review of the
// (a)+(b) build). Evidence classes per GPT's own filing: items
// 1, 2 and 4 were BEHAVIORALLY REPRODUCED by GPT in isolated
// SQLite; items 3 and 5 are SOURCE-EVIDENCED ONLY (read from the
// code, not reproduced). The tests below pin the fixed behavior
// for all five regardless of the class of the original finding.
// ------------------------------------------------------------

// Item 1 (REPRODUCED): the refund basis SET was not monotonic —
// an older refund event carrying a smaller cumulative
// amount_refunded, delivered after a newer one, reduced the
// recorded basis and inflated the retained credit.
test('credit basis: an out-of-order older refund event cannot reduce the recorded basis', async () => {
  const env = await creditFixture();
  // The newer cumulative state lands first: 25000 of 40000 refunded.
  assert.equal((await handleStripeWebhook(await signed(refundEvent('evt_rf_ooo_new', 25000, 're_ooo2', 15000)), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.equal(env.DB.raw.prepare("SELECT refunded_amount_cents FROM leads WHERE id='buyer'").get().refunded_amount_cents, 25000);
  assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 15000, ambiguous: false });
  // A stale redelivery of the earlier state (cumulative 10000) must
  // not rewind the basis: the recorded value is monotonic.
  assert.equal((await handleStripeWebhook(await signed(refundEvent('evt_rf_ooo_old', 10000, 're_ooo1', 10000)), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.equal(env.DB.raw.prepare("SELECT refunded_amount_cents FROM leads WHERE id='buyer'").get().refunded_amount_cents, 25000);
  assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 15000, ambiguous: false });
  const trigger = await triggerFinal(env);
  assert.equal(trigger.status, 201);
  assert.equal(finalInvoiceCents(env), 99700 - 15000);
});

// Item 2 (REPRODUCED): migration 0023 zero-initialized the new
// basis columns with no backfill, so a row refunded BEFORE 0023
// read as fully retained. Migration 0024 reconciles from the
// rows' own recorded states. The harness builds its DB from the
// full migration chain (0024 included, a no-op on empty tables),
// so this test seeds pre-0023-shaped rows and re-applies the
// 0024 statements exactly as a production flip would.
test('credit basis: migration 0024 backfills pre-0023 refunded and disputed rows', async () => {
  const env = environment();
  env.DB.raw.exec("INSERT INTO leads(id,created_at,name,email,status,paid_at,paid_amount_cents,refunded_amount_cents,dispute_open) VALUES('old-refunded','2020','Old','old@example.test','refunded',1,40000,0,0)");
  env.DB.raw.exec("INSERT INTO leads(id,created_at,name,email,status,paid_at,paid_amount_cents,refunded_amount_cents,dispute_open) VALUES('old-disputed','2020','Old D','oldd@example.test','disputed',1,40000,0,0)");
  // Before the backfill, the refunded row reads as fully retained —
  // the zero-initialization defect.
  assert.deepEqual(await resolveSessionCreditCents(env, 'old-refunded', true), { cents: 40000, ambiguous: false });
  const backfill = readFileSync(new URL('../migrations/0024_backfill_credit_basis.sql', import.meta.url), 'utf8');
  env.DB.raw.exec(backfill);
  // After: the refunded row's basis is reconciled (no credit), and
  // the disputed row's open dispute suspends its credit.
  assert.deepEqual(await resolveSessionCreditCents(env, 'old-refunded', true), { cents: 0, ambiguous: false });
  const disputed = await resolveSessionCreditCents(env, 'old-disputed', true);
  assert.equal(disputed.cents, 0);
  assert.equal(disputed.ambiguous, true);
  assert.equal(disputed.suspended, true);
  // Idempotent: a second application changes nothing.
  env.DB.raw.exec(backfill);
  assert.deepEqual(await resolveSessionCreditCents(env, 'old-refunded', true), { cents: 0, ambiguous: false });
});

// Item 3 (SOURCE-EVIDENCED ONLY): the credit-basis read's broad
// catch returned the paid amount with refunded=0 / disputeOpen=
// false on ANY error, so a post-migration read failure silently
// authorized full credit. Only the genuine pre-schema error
// ('no such column') may take the legacy fallback now.
test('credit basis: a non-schema basis read failure is ambiguous and authorizes no credit', async () => {
  const env = await creditFixture();
  const realPrepare = env.DB.prepare;
  env.DB = { ...env.DB, prepare: (sql, ...rest) => {
    if (String(sql).includes('refunded_amount_cents')) throw new Error('synthetic D1 failure');
    return realPrepare(sql, ...rest);
  } };
  const errors = [];
  const realError = console.error;
  console.error = (...args) => { errors.push(args.join(' ')); };
  try {
    const resolved = await resolveSessionCreditCents(env, 'buyer', true);
    assert.equal(resolved.cents, 0, 'a failed basis read must not authorize any credit');
    assert.equal(resolved.ambiguous, true, 'a failed basis read must take the ambiguous path');
    assert.ok(errors.some(line => line.includes('credit basis read failed')), 'the failure must be logged');
    assert.equal((await triggerFinal(env)).status, 409, 'the billing consumer must refuse on a failed basis read');
  } finally {
    console.error = realError;
  }
});

test('credit basis: the pre-schema (no such column) read still takes the legacy fallback', async () => {
  const env = await creditFixture();
  const realPrepare = env.DB.prepare;
  env.DB = { ...env.DB, prepare: (sql, ...rest) => {
    if (String(sql).includes('refunded_amount_cents')) throw new Error('no such column: refunded_amount_cents');
    return realPrepare(sql, ...rest);
  } };
  assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 40000, ambiguous: false });
});


// ---------------------------------------------------------------
// Payment identity integrity: missing, stale, unmatched and rotated PI.
// ---------------------------------------------------------------
test('payment identity: rotated payment intent keeps disputes isolated to the original lead', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 const paidAt = Math.floor(Date.now() / 1000);
 // New lead with new PI (repurchase scenario), separate from fixture's buyer
 db.exec("INSERT INTO leads(id,created_at,name,email,status,stripe_payment_intent_id,paid_amount_cents,dispute_open) VALUES('new_lead','2021','New','new@example.test','paid','pi_new',40000,0)");
 // Replay original dispute against new PI - should not affect new lead
 await okDispute(env, 'evt_old_replay_newpi', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_old', pi: 'pi_original', chargeId: 'ch_old' });
 assert.equal(db.prepare("select dispute_open from leads where stripe_payment_intent_id='pi_new'").get().dispute_open, 0);
 // Fixture buyer with its PI stays paid and unrestricted
 assert.equal(db.prepare("select dispute_open from leads where id='buyer'").get().dispute_open, 0);
 assert.equal((await resolveSessionCreditCents(env, 'new_lead', true)).cents, 40000);
});

test('payment identity: missing payment intent preserves current-payment credit while recording unmatched movement', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 await okDispute(env, 'evt_unmatched', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_unmatched', pi: '', chargeId: '' });
 assert.equal(db.prepare("select count(*) n from revenue where source_id='dispute:dp_unmatched:opened'").get().n, 1);
 assert.equal(db.prepare("select dispute_open from leads where id='buyer'").get().dispute_open, 0);
 assert.equal((await resolveSessionCreditCents(env, 'buyer', true)).cents, 40000);
});

test('unmatched dispute cannot affect another customer\'s credit or status', async () => {
  const env = await creditFixture(), db = env.DB.raw;
  // Another customer with their own payment, PI and credit
  db.exec("INSERT INTO leads(id,created_at,name,email,status,stripe_payment_intent_id,paid_amount_cents,dispute_open) VALUES('other_lead','2021','Other','other@example.test','paid','pi_other',40000,0)");
  // Unmatched dispute with NO payment intent — nothing can be attributed to any lead
  await okDispute(env, 'evt_unmatched_no_pi', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_unmatched_no_pi', pi: '', chargeId: 'ch_none' });
  assert.equal(db.prepare("select status from leads where id='other_lead'").get().status, 'paid', 'another customer\'s status untouched');
  assert.equal(db.prepare("select dispute_open from leads where id='other_lead'").get().dispute_open, 0, 'another customer\'s dispute flag untouched');
  assert.equal(db.prepare("select refunded_amount_cents from leads where id='other_lead'").get().refunded_amount_cents, 0, 'another customer\'s refunded amount untouched');
  assert.equal(db.prepare("select paid_amount_cents from leads where id='other_lead'").get().paid_amount_cents, 40000, 'another customer\'s paid amount untouched');
  // Buyer's credit is untouched
  assert.equal((await resolveSessionCreditCents(env, 'buyer', true)).cents, 40000, 'buyer credit untouched');
});

test('unmatched dispute cannot disappear without an actionable reconciliation record', async () => {
  const env = await creditFixture(), db = env.DB.raw;
  // Create an ambiguous legacy movement so the unmatched dispute routes to reconciliation
  db.exec("INSERT INTO revenue(source,source_id,amount_cents,paid,description,occurred_at) VALUES('stripe','legacy-unmatched',-40000,0,'dispute opened',strftime('%Y-%m-%dT%H:%M:%fZ','now'))");
  const before = db.prepare('select count(*) n from dispute_reconciliation').get().n;
  await okDispute(env, 'evt_unmatched_ambiguous', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_unmatched_ambiguous', pi: '', chargeId: 'ch_none', amount: 40000 });
  const after = db.prepare('select count(*) n from dispute_reconciliation').get().n;
  assert.equal(after, before + 1, 'unmatched ambiguous event creates a reconciliation record');
  const rec = db.prepare("select * from dispute_reconciliation where event_id='evt_unmatched_ambiguous'").get();
  assert.ok(rec, 'reconciliation record exists and is queryable');
  assert.equal(rec.dispute_id, 'dp_unmatched_ambiguous', 'reconciliation record captures the dispute id');
  assert.equal(rec.candidate_count, 1, 'reconciliation record flags the ambiguous candidate for founder review');
});

test('unmatched dispute cannot create misleading financial records on any lead', async () => {
  const env = await creditFixture(), db = env.DB.raw;
  // Unmatched dispute (no PI, no lead)
  await okDispute(env, 'evt_unmatched_financial', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_unmatched_financial', pi: '', chargeId: '', amount: 40000 });
  
  // 1. Verify revenue row created (contra ledger entry) with exact identity
  const revenueRow = db.prepare("select * from revenue where source_id='dispute:dp_unmatched_financial:opened'").get();
  assert.ok(revenueRow, 'movement key revenue row recorded once');
  assert.equal(revenueRow.project_id, null, 'no lead-specific revenue row');
  assert.equal(revenueRow.amount_cents, -40000, 'contra entry has correct negative amount');
  assert.equal(revenueRow.currency, 'usd', 'contra entry has correct currency');
  assert.equal(revenueRow.description, 'dispute opened', 'contra entry has correct ledger classification');
  
  // 2. Verify buyer status and paid_amount untouched
  assert.equal(db.prepare("select paid_amount_cents from leads where id='buyer'").get().paid_amount_cents, 40000, 'buyer paid amount untouched');
  assert.equal(db.prepare("select status from leads where id='buyer'").get().status, 'paid', 'buyer status untouched');
  
  // 3. Verify redelivery idempotency (no duplicate revenue row)
  await okDispute(env, 'evt_unmatched_financial', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_unmatched_financial', pi: '', chargeId: '' });
  assert.equal(db.prepare("select count(*) n from revenue where source_id='dispute:dp_unmatched_financial:opened'").get().n, 1, 'redelivery does not duplicate movement row');
});

test('provider failure: Stripe API lookup failures are logged and do not block handler', async t => {
 const env = await creditFixture(), db = env.DB.raw;
 env.STRIPE_API_KEY = 'synthetic';
 t.mock.method(globalThis, 'fetch', async () => Response.error()); // Fail lookup
 await okDispute(env, 'evt_fail_lookup', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_fail' });
 assert.equal(db.prepare("select status from leads where id='buyer'").get().status, 'disputed');
 assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n, 0);
});

test('terminal classification: varied Stripe terminal outcomes correctly close disputes', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 for (const [status, expectedStatus] of [['lost', 'refunded'], ['charge_refunded', 'refunded'], ['warning_closed', 'paid']]) {
  await okDispute(env, 'evt_' + status, 'charge.dispute.closed', status, { disputeId: 'dp_' + status });
  assert.equal(db.prepare("select status from leads where id='buyer'").get().status, expectedStatus, `status must be ${expectedStatus} for ${status}`);
  db.exec('DELETE FROM payment_disputes; DELETE FROM dispute_closures; UPDATE leads SET status=\'paid\', dispute_open=0 WHERE id=\'buyer\'');
 }
});

// Item 4 (REPRODUCED): the dispute handler resolved the lead by
// payment intent but wrote dispute_open by lead id alone, so an
// old purchase's dispute could set the flag on a repurchased
// lead's new basis. The basis writes now bind the payment intent
// in their WHERE clauses.
const disputeEventFor = (id, type, status, paymentIntent, chargeId) => ({
  id, created: Math.floor(Date.now() / 1000), type, livemode: true,
  data: { object: {
    id: `dp_${paymentIntent}`, charge: { id: chargeId, payment_intent: paymentIntent },
    amount: 40000, currency: 'usd', status, reason: 'general',
  } },
});

test('credit basis: a dispute against a previous payment cannot touch the repurchased basis', async () => {
  const env = await creditFixture();
  // Repurchase: the lead pays again under a new payment intent.
  // updateLeadPaidState resets the basis for the new payment.
  await updateLeadPaidState(env, 'buyer', Math.floor(Date.now() / 1000) + 60, 40000, 'pi_credit_b');
  assert.equal(env.DB.raw.prepare("SELECT stripe_payment_intent_id FROM leads WHERE id='buyer'").get().stripe_payment_intent_id, 'pi_credit_b');
  // A dispute opens against the OLD payment (pi_credit): it resolves
  // no lead (the lead's current intent is pi_credit_b) and writes
  // nothing against the new basis.
  assert.equal((await handleStripeWebhook(await signed(disputeEventFor('evt_dp_oldpi', 'charge.dispute.created', 'needs_response', 'pi_credit', 'ch_credit')), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.equal(env.DB.raw.prepare("SELECT dispute_open FROM leads WHERE id='buyer'").get().dispute_open, 0);
  assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 40000, ambiguous: false });
  // A dispute against the CURRENT payment (pi_credit_b) binds and
  // suspends the credit as designed.
  assert.equal((await handleStripeWebhook(await signed(disputeEventFor('evt_dp_newpi', 'charge.dispute.created', 'needs_response', 'pi_credit_b', 'ch_credit_b')), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.equal(env.DB.raw.prepare("SELECT dispute_open FROM leads WHERE id='buyer'").get().dispute_open, 1);
  const suspended = await resolveSessionCreditCents(env, 'buyer', true);
  assert.equal(suspended.cents, 0);
  assert.equal(suspended.ambiguous, true);
});

test('credit basis: the dispute basis write itself is bound to payment identity (resolve/write race)', async () => {
  const env = await creditFixture();
  // Inject the race deterministically: the lead is resolved under
  // pi_credit, then a repurchase rotates the row's payment intent
  // BEFORE the handler's dispute_open write executes. The write's
  // own WHERE clause must make it a no-op — resolution alone would
  // have set the flag on the new payment's basis.
  const realPrepare = env.DB.prepare;
  let rotated = false;
  env.DB = { ...env.DB, prepare: (sql, ...rest) => {
    const stmt = realPrepare(sql, ...rest);
    if (String(sql).includes('SET dispute_open = 1')) {
      // The harness's bind() returns a fresh statement object, so the
      // interception has to ride the bound statement's run().
      return { ...stmt, bind: (...values) => {
        const bound = stmt.bind(...values);
        return { ...bound, run: async (...args) => {
          if (!rotated) {
            rotated = true;
            env.DB.raw.exec("UPDATE leads SET stripe_payment_intent_id = 'pi_rotated' WHERE id = 'buyer'");
          }
          return bound.run(...args);
        } };
      } };
    }
    return stmt;
  } };
  assert.equal((await handleStripeWebhook(await signed(disputeEventFor('evt_dp_race', 'charge.dispute.created', 'needs_response', 'pi_credit', 'ch_credit')), webhookEnv(env), env.ctx)).status, 200);
  await Promise.all(env.tasks.splice(0));
  assert.equal(rotated, true, 'the test must actually inject the rotation before the basis write');
  assert.equal(env.DB.raw.prepare("SELECT dispute_open FROM leads WHERE id='buyer'").get().dispute_open, 0,
    'the basis write must no-op when the payment intent rotated after resolution');
});

// Item 5 (SOURCE-EVIDENCED ONLY): the forced-failure test for the
// KV fallback proves a SEQUENTIAL cap only — the fallback's
// read/increment/deferred-write is non-atomic under concurrency,
// and the acceptance record now states that bound instead of
// claiming enforcement. This test pins the read-side hardening:
// a present-but-unparseable stored value is named as counter
// corruption in the log (a missing key stays the silent normal
// case) and the submission still counts from 0.
test('contact IP limiter KV fallback names an unparseable stored value as counter corruption', async t => {
  mockSiteverify(t);
  const env = environment();
  const kv = new Map([['rl:contact-ip:unknown', 'not-a-count']]);
  env.CONFIG = {
    get: async key => (kv.has(key) ? kv.get(key) : null),
    put: async (key, value) => { kv.set(key, String(value)); },
  };
  const realPrepare = env.DB.prepare;
  env.DB = { ...env.DB, prepare: (sql, ...rest) => {
    if (String(sql).includes('rate_limit_counters')) throw new Error('no such table: rate_limit_counters');
    return realPrepare(sql, ...rest);
  } };
  const errors = [];
  const realError = console.error;
  console.error = (...args) => { errors.push(args.join(' ')); };
  try {
    const res = await postContact(env, {
      name: 'Corrupt Counter', email: 'corrupt@example.test', business_name: 'Fallback Kitchen',
      message: 'A synthetic enquiry over a corrupted fallback counter.', turnstile_token: 'synthetic-token',
    });
    assert.equal(res.status, 201, 'the availability posture holds: corruption must not block a legitimate submission');
    await Promise.all(env.tasks.splice(0));
    assert.ok(errors.some(line => line.includes('counter corruption')), 'the unparseable value must be logged as counter corruption');
    assert.equal(kv.get('rl:contact-ip:unknown'), '1', 'the counter restarts from 0 and stores the fresh count');
  } finally {
    console.error = realError;
  }
});

test('MER-008 local inquiry, session, final invoice, replay and refund reconcile', async t => {
  mockSiteverify(t);
  const env = environment();
  const db = env.DB.raw;
  const flush = async () => { while (env.tasks.length) await Promise.all(env.tasks.splice(0)); };
  const created = Math.floor(Date.now()/1000);
  const send = async event => {
    const res = await handleStripeWebhook(await signed(event), webhookEnv(env), env.ctx);
    assert.equal(res.status, 200);
    await flush();
  };
  assert.equal((await postContact(env, quizRequest)).status, 201);
  await flush();
  const buyer = db.prepare('SELECT id FROM leads').get().id;
  // Simulate the approved operator linkage. No provider or real money.
  db.prepare("UPDATE leads SET stripe_session_id='cs_journey' WHERE id=?").run(buyer);
  const session = { id:'evt_session', created, type:'checkout.session.completed', livemode:true,
    data:{object:{id:'cs_journey',payment_intent:'pi_credit',payment_status:'paid',
      amount_total:40000,currency:'usd',metadata:{lead_id:buyer}}}};
  await send(session);
  await send(session);
  assert.equal((await resolveSessionCreditCents(env,buyer,true)).cents,40000);
  db.prepare("INSERT INTO projects(id,name,package_name,price_cents,status,lead_id) VALUES('proj','Proj','sprint',99700,'active',?)").run(buyer);
  assert.equal((await triggerFinal(env)).status,201);
  assert.equal(finalInvoiceCents(env),59700);
  const invoice = db.prepare('SELECT id FROM invoices').get();
  const paid = {id:'evt_final',created,type:'invoice.paid',livemode:true,
    data:{object:{id:'in_journey',amount_paid:59700,currency:'usd',metadata:{invoice_id:invoice.id}}}};
  await send(paid);
  await send(paid);
  assert.equal(db.prepare('SELECT status FROM invoices').get().status,'paid');
  const totals = () => ({...db.prepare('SELECT SUM(transaction_count) n, SUM(dollars) net, SUM(gross_dollars) gross, SUM(contra_dollars) contra FROM v_monthly_revenue').get()});
  assert.deepEqual(totals(),{n:2,net:997,gross:997,contra:0});
  const refund = refundEvent('evt_return',10000,'re_return',10000);
  await send(refund);
  await send(refund);
  assert.deepEqual(totals(),{n:3,net:897,gross:997,contra:-100});
  assert.equal((await resolveSessionCreditCents(env,buyer,true)).cents,30000);
});
test('late created after won',async()=> {
 const env=await creditFixture();
 for(const [id,type,status] of [['a','created','needs_response'],['b','closed','won'],['a','created','needs_response']]){
 const res=await handleStripeWebhook(await signed(disputeEvent(id,'charge.dispute.'+type,status)),webhookEnv(env),env.ctx); assert.equal(res.status,200); await Promise.all(env.tasks.splice(0));}
 console.log(env.DB.raw.prepare('select status,dispute_open from leads').get());
 assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,40000);
});
test('outbox write failure then receipt recovery',async t=>{
 mockSiteverify(t);const env=environment(), batch=env.DB.batch;
 env.DB.batch=async()=>{throw Error('simulated outage')};
 try {console.log('initial', (await postContact(env,quizRequest)).status)} catch(e){console.log(e.message)}
 env.DB.batch=batch;
 console.log('retry', (await postContact(env,quizRequest)).status);
 assert.equal(env.DB.raw.prepare('select count(*) n from email_outbox').get().n,2);
});
test('additional different delivery id',async()=>{
 const env=await creditFixture();
 for(const [id,type,status] of [['a','created','needs_response'],['b','closed','won'],['c','created','needs_response']]){
 const res=await handleStripeWebhook(await signed(disputeEvent(id,'charge.dispute.'+type,status)),webhookEnv(env),env.ctx); assert.equal(res.status,200); await Promise.all(env.tasks.splice(0));}
 assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,40000);
 assert.equal(env.DB.raw.prepare('select sum(amount_cents) n from revenue').get().n,0);
});
test('additional conflicting test receipt',async t=>{
 mockSiteverify(t);const env=environment(), batch=env.DB.batch;
 env.DB.batch=async statements=>{
 env.DB.batch=batch;
 assert.equal((await postContact(env,{...quizRequest,test_mode:true})).status,201);
 return batch(statements)};
 assert.equal((await postContact(env,quizRequest)).status,409);
 assert.equal(env.DB.raw.prepare('select count(*) n from email_outbox').get().n,0);
});
test('additional transaction rollback',async t=>{
 mockSiteverify(t);const env=environment(), db=env.DB.raw;
 db.exec("CREATE TRIGGER abort_job BEFORE INSERT ON email_outbox WHEN (SELECT count(*) FROM email_outbox)>0 BEGIN SELECT RAISE(ABORT,'fail'); END;");
 assert.equal((await postContact(env,quizRequest)).status,500);
 assert.equal(db.prepare('select count(*) n from leads').get().n,0);
 assert.equal(db.prepare('select count(*) n from email_outbox').get().n,0);
});
test('additional closure rollback',async()=>{
 const env=await creditFixture(),db=env.DB.raw;
 const send=async ev=>{const r=await handleStripeWebhook(await signed(ev),webhookEnv(env),env.ctx);await Promise.all(env.tasks.splice(0));return r.status};
 assert.equal(await send(disputeEvent('a','charge.dispute.created','needs_response')),200);
 db.exec("CREATE TRIGGER abort_close BEFORE UPDATE ON leads BEGIN SELECT RAISE(ABORT,'fail'); END;");
 const ev=disputeEvent('b','charge.dispute.closed','won');
 try{assert.equal(await send(ev),500)}catch(e){if(!String(e).includes('fail'))throw e}
 assert.equal(db.prepare('select count(*) n from dispute_closures').get().n,0);
 db.exec('DROP TRIGGER abort_close');
 assert.equal(await send(ev),200);
 assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,40000);
 assert.equal(db.prepare('select sum(amount_cents) n from revenue').get().n,0);
});
// Historical upgrade regression: pre-0025 dispute rows are keyed by Stripe
// event id and carry no closure row. A late open/close replay must not
// double-book or reopen the dispute, and must not rename legacy rows. For the
// pre-upgrade replay the provider confirms the dispute is already terminal;
// an active created event with the same amount must still restrict credit.
for(const historical of [true,false])test('legacy dispute replay '+historical,async(t)=>{
 const env=await creditFixture(),db=env.DB.raw;
 if(historical){
  env.STRIPE_API_KEY='synthetic';
  t.mock.method(globalThis,'fetch',async url=>{
   assert.equal(String(url),'https://api.stripe.com/v1/disputes/dp_credit');
   return Response.json({id:'dp_credit',status:'won',amount:40000});
  });
 }
 const send=async(id,type,status)=>{assert.equal((await handleStripeWebhook(await signed(disputeEvent(id,'charge.dispute.'+type,status)),webhookEnv(env),env.ctx)).status,200);await Promise.all(env.tasks.splice(0))};
 await send('evt_a','created','needs_response');await send('evt_b','closed','won');
 if(historical)db.exec("DELETE FROM dispute_closures; DELETE FROM payment_disputes; UPDATE revenue SET source_id=CASE WHEN amount_cents<0 THEN 'evt_a' ELSE 'evt_b' END;");
 await send('evt_c','created','needs_response');
 assert.equal(db.prepare("select status,dispute_open from leads where id='buyer'").get().status,'paid');
 assert.equal(db.prepare("select count(*) n,sum(amount_cents) total from revenue").get().n,2);
 assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,40000);
 await send('evt_d','closed','won');
 assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,40000);
 assert.equal(db.prepare('select sum(amount_cents) n from revenue').get().n,0);
 assert.equal(db.prepare('select count(*) n from revenue').get().n,2);
 if(historical){
  assert.deepEqual(db.prepare('select source_id from revenue order by source_id').all().map(r=>r.source_id),['evt_a','evt_b']);
  assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n,2);
 }else{
  assert.equal(db.prepare("select count(*) n from revenue where source_id like 'dispute:%'").get().n,2);
  assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n,0);
 }
 assert.equal(db.prepare('select count(*) n from dispute_closures').get().n,1);
});

const makeDispute = (id, type, status, { disputeId = 'dp_credit', chargeId = 'ch_credit', pi = 'pi_credit', amount = 40000 } = {}) => ({
 id, created: Math.floor(Date.now() / 1000), type, livemode: true,
 data: { object: { id: disputeId, charge: { id: chargeId, payment_intent: pi }, amount, currency: 'usd', status, reason: 'general' } },
});
const seedLegacyRow = (db, id, sourceId, amount, description, paid, metadata = '{"event_type":"charge.dispute.created"}') =>
 db.prepare("INSERT INTO revenue(id,created_at,occurred_at,source,source_id,project_id,amount_cents,currency,description,metadata,paid) VALUES(?,?,?,?,?,NULL,?,'usd',?,?,?)")
  .run(id, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 'stripe', sourceId, amount, description, metadata, paid);
const seedLegacyPair = (db, { openRow = 'legacy_open', winRow = 'legacy_win', openSource = 'evt_old_open', winSource = 'evt_old_won', amount = 40000 } = {}) => {
 seedLegacyRow(db, openRow, openSource, -amount, 'dispute opened', 0);
 seedLegacyRow(db, winRow, winSource, amount, 'dispute won - funds returned', 1);
};
const sendWebhook = async (env, ev) => {
 const res = await handleStripeWebhook(await signed(ev), webhookEnv(env), env.ctx);
 await Promise.all(env.tasks.splice(0));
 return res;
};
const sendDisputeOk = async (env, ev) => { const res = await sendWebhook(env, ev); assert.equal(res.status, 200); return res; };
const okDispute = (env, id, type, status, opts) => sendDisputeOk(env, makeDispute(id, type, status, opts));

test('adversarial legacy: unrelated identical dispute cannot claim historical rows', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 seedLegacyPair(db);
 await okDispute(env, 'evt_new_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_second' });
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'disputed', dispute_open: 1 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 0, ambiguous: true, suspended: true });
 assert.equal((await triggerFinal(env)).status, 409);
 assert.deepEqual(db.prepare('select source_id, amount_cents from revenue order by source_id').all().map(r => ({ ...r })), [
  { source_id: 'evt_old_open', amount_cents: -40000 }, { source_id: 'evt_old_won', amount_cents: 40000 },
 ]);
 await okDispute(env, 'evt_new_win', 'charge.dispute.closed', 'won', { disputeId: 'dp_second' });
 assert.deepEqual(db.prepare('select source_id, amount_cents from revenue order by source_id').all().map(r => ({ ...r })), [
  { source_id: 'evt_old_open', amount_cents: -40000 }, { source_id: 'evt_old_won', amount_cents: 40000 },
 ]);
 assert.equal(db.prepare("select count(*) n from revenue where source_id like 'dispute:%'").get().n, 0);
 const recon = db.prepare('select event_id, dispute_id, payment_intent_id, outcome, candidate_count from dispute_reconciliation order by event_id').all().map(r => ({ ...r }));
 assert.deepEqual(recon, [
  { event_id: 'evt_new_open', dispute_id: 'dp_second', payment_intent_id: 'pi_credit', outcome: 'opened', candidate_count: 1 },
  { event_id: 'evt_new_win', dispute_id: 'dp_second', payment_intent_id: 'pi_credit', outcome: 'won', candidate_count: 1 },
 ]);
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'paid', dispute_open: 0 });
 assert.equal((await resolveSessionCreditCents(env, 'buyer', true)).cents, 40000);
});

test('adversarial legacy: multiple same-customer disputes do not cross-associate', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 seedLegacyRow(db, 'small_open', 'evt_small_open', -10000, 'dispute opened', 0);
 seedLegacyRow(db, 'small_win', 'evt_small_won', 10000, 'dispute won - funds returned', 1);
 seedLegacyRow(db, 'large_open', 'evt_large_open', -40000, 'dispute opened', 0);
 await okDispute(env, 'evt_new_small', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_new_small', amount: 10000 });
 await okDispute(env, 'evt_new_large', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_new_large', amount: 40000 });
 assert.deepEqual(db.prepare('select source_id from revenue order by id').all().map(r => r.source_id), ['evt_large_open', 'evt_small_open', 'evt_small_won']);
 const counts = db.prepare('select candidate_count from dispute_reconciliation order by event_id').all().map(r => r.candidate_count);
 assert.deepEqual(counts, [1, 1]);
 assert.equal(db.prepare("select count(*) n from revenue where source_id like 'dispute:%'").get().n, 0);
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'disputed', dispute_open: 1 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 0, ambiguous: true, suspended: true });
});

test('adversarial legacy: different customers with identical amounts stay isolated', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 const paidAt = Math.floor(Date.now() / 1000);
 db.exec("INSERT INTO leads(id,created_at,name,email,status) VALUES('other','2020','Other','other@example.test','new')");
 await updateLeadPaidState(env, 'other', paidAt, 40000, 'pi_other');
 seedLegacyPair(db);
 await okDispute(env, 'evt_buyer_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_buyer' });
 await okDispute(env, 'evt_buyer_win', 'charge.dispute.closed', 'won', { disputeId: 'dp_buyer' });
 assert.deepEqual(db.prepare('select source_id from revenue order by source_id').all().map(r => r.source_id), ['evt_old_open', 'evt_old_won']);
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'paid', dispute_open: 0 });
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='other'").get() }, { status: 'paid', dispute_open: 0 });
 assert.equal((await resolveSessionCreditCents(env, 'buyer', true)).cents, 40000);
 assert.equal((await resolveSessionCreditCents(env, 'other', true)).cents, 40000);
 assert.deepEqual(db.prepare('select payment_intent_id from dispute_reconciliation order by event_id').all().map(r => r.payment_intent_id), ['pi_credit', 'pi_credit']);
});

test('adversarial legacy: partial refunds sharing dispute values are not candidates', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 assert.equal((await sendWebhook(env, refundEvent('evt_rf_part', 10000, 're_part', 10000))).status, 200);
 const refundBefore = { ...db.prepare("select source_id, amount_cents from revenue where description='refund'").get() };
 seedLegacyRow(db, 'legacy_small', 'evt_legacy_small', -10000, 'dispute opened', 0);
 await okDispute(env, 'evt_new_small', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_new_small', amount: 10000 });
 assert.deepEqual(db.prepare("select source_id, amount_cents from revenue where description='refund'").all().map(r => ({ ...r })), [refundBefore]);
 assert.deepEqual(db.prepare('select source_id, amount_cents from revenue order by source_id').all().map(r => ({ ...r })), [
  refundBefore, { source_id: 'evt_legacy_small', amount_cents: -10000 },
 ].sort((a, b) => a.source_id.localeCompare(b.source_id)));
 await okDispute(env, 'evt_new_full', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_new_full', amount: 40000 });
 const full = db.prepare("select source_id, amount_cents from revenue where source_id='dispute:dp_new_full:opened'").get();
 assert.deepEqual({ ...full }, { source_id: 'dispute:dp_new_full:opened', amount_cents: -40000 });
 assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n, 1);
});

test('adversarial legacy: multiple eligible historical rows are preserved', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 seedLegacyRow(db, 'old_a', 'evt_old_a', -40000, 'dispute opened', 0);
 seedLegacyRow(db, 'old_b', 'evt_old_b', -40000, 'dispute opened', 0);
 await okDispute(env, 'evt_new_multi', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_multi' });
 await okDispute(env, 'evt_new_multi', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_multi' });
 assert.deepEqual(db.prepare('select source_id from revenue order by source_id').all().map(r => r.source_id), ['evt_old_a', 'evt_old_b']);
 assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n, 1);
 assert.equal(db.prepare("select candidate_count from dispute_reconciliation where event_id='evt_new_multi'").get().candidate_count, 2);
 assert.equal(db.prepare("select count(*) n from revenue where source_id like 'dispute:%'").get().n, 0);
});

test('adversarial legacy: missing and conflicting historical identifiers are preserved', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 seedLegacyRow(db, 'missing_id', '', -40000, 'dispute opened', 0, '{}');
 seedLegacyRow(db, 'conflict_id', 'evt_conflict', 40000, 'dispute won - funds returned', 1, '{"event_type":"charge.dispute.created"}');
 await okDispute(env, 'evt_missing_new', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_missing' });
 await okDispute(env, 'evt_conflict_new', 'charge.dispute.closed', 'won', { disputeId: 'dp_conflict' });
 assert.deepEqual(db.prepare('select id, source_id from revenue order by id').all().map(r => ({ ...r })), [
  { id: 'conflict_id', source_id: 'evt_conflict' }, { id: 'missing_id', source_id: '' },
 ]);
 assert.deepEqual(db.prepare('select event_id, candidate_count from dispute_reconciliation order by event_id').all().map(r => ({ ...r })), [
  { event_id: 'evt_conflict_new', candidate_count: 1 }, { event_id: 'evt_missing_new', candidate_count: 1 },
 ]);
 assert.equal(db.prepare("select count(*) n from revenue where source_id like 'dispute:%'").get().n, 0);
});

test('adversarial legacy: repeated and reordered events stay idempotent', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 seedLegacyPair(db);
 await okDispute(env, 'evt_late_win', 'charge.dispute.closed', 'won', { disputeId: 'dp_late' });
 await okDispute(env, 'evt_late_win', 'charge.dispute.closed', 'won', { disputeId: 'dp_late' });
 await okDispute(env, 'evt_late_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_late' });
 await okDispute(env, 'evt_late_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_late' });
 await okDispute(env, 'evt_late_win', 'charge.dispute.closed', 'won', { disputeId: 'dp_late' });
 assert.equal(db.prepare('select count(*) n from revenue').get().n, 2);
 assert.equal(db.prepare('select sum(amount_cents) n from revenue').get().n, 0);
 assert.equal(db.prepare('select count(*) n from dispute_closures').get().n, 1);
 assert.deepEqual(db.prepare('select event_id, outcome from dispute_reconciliation order by event_id').all().map(r => ({ ...r })), [
  { event_id: 'evt_late_open', outcome: 'opened' }, { event_id: 'evt_late_win', outcome: 'won' },
 ]);
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'paid', dispute_open: 0 });
 assert.equal((await resolveSessionCreditCents(env, 'buyer', true)).cents, 40000);
});

test('adversarial legacy: concurrent webhook execution preserves state', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 seedLegacyPair(db);
 const events = [
  makeDispute('evt_conc_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_conc' }),
  makeDispute('evt_conc_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_conc' }),
  makeDispute('evt_conc_win', 'charge.dispute.closed', 'won', { disputeId: 'dp_conc' }),
 ];
 const requests = await Promise.all(events.map(ev => signed(ev)));
 const responses = await Promise.all(requests.map(req => handleStripeWebhook(req, webhookEnv(env), env.ctx)));
 await Promise.all(env.tasks.splice(0));
 assert.deepEqual(responses.map(r => r.status), [200, 200, 200]);
 assert.equal(db.prepare('select count(*) n from revenue').get().n, 2);
 assert.deepEqual(db.prepare('select source_id from revenue order by source_id').all().map(r => r.source_id), ['evt_old_open', 'evt_old_won']);
 assert.equal(db.prepare('select count(*) n from dispute_closures').get().n, 1);
 assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n, 2);
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'paid', dispute_open: 0 });
});

test('current-payment state: interrupted reconciliation retains state, closure rolls back, and retries recover', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 seedLegacyPair(db);
 db.exec("CREATE TRIGGER abort_recon BEFORE INSERT ON dispute_reconciliation WHEN NEW.event_id='evt_fail_open' BEGIN SELECT RAISE(ABORT,'fail_recon'); END;");
 let failed;
 try { const res = await sendWebhook(env, makeDispute('evt_fail_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_fail' })); failed = res.status; }
 catch (e) { assert.match(String(e), /fail_recon/); failed = 500; }
 assert.equal(failed, 500);
 assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n, 0);
 assert.equal(db.prepare('select count(*) n from revenue').get().n, 2);
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'disputed', dispute_open: 1 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 0, ambiguous: true, suspended: true });
 db.exec('DROP TRIGGER abort_recon');
 await okDispute(env, 'evt_fail_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_fail' });
 assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n, 1);
 assert.equal(db.prepare('select count(*) n from revenue').get().n, 2);
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'disputed', dispute_open: 1 });

 db.exec("CREATE TRIGGER abort_close BEFORE UPDATE ON leads BEGIN SELECT RAISE(ABORT,'fail_close'); END;");
 let failedClose;
 try { const res = await sendWebhook(env, makeDispute('evt_fail_win', 'charge.dispute.closed', 'won', { disputeId: 'dp_fail' })); failedClose = res.status; }
 catch (e) { assert.match(String(e), /fail_close/); failedClose = 500; }
 assert.equal(failedClose, 500);
 assert.equal(db.prepare("select count(*) n from dispute_reconciliation where event_id='evt_fail_win'").get().n, 0);
 assert.equal(db.prepare("select count(*) n from dispute_closures where dispute_id='dp_fail'").get().n, 0);
 assert.equal(db.prepare('select count(*) n from revenue').get().n, 2);
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'disputed', dispute_open: 1 });
 db.exec('DROP TRIGGER abort_close');
 await okDispute(env, 'evt_fail_win', 'charge.dispute.closed', 'won', { disputeId: 'dp_fail' });
 assert.equal(db.prepare("select count(*) n from dispute_reconciliation where event_id='evt_fail_win'").get().n, 1);
 assert.equal(db.prepare("select count(*) n from dispute_closures where dispute_id='dp_fail'").get().n, 1);
 assert.equal(db.prepare('select count(*) n from revenue').get().n, 2);
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'paid', dispute_open: 0 });
 assert.equal((await resolveSessionCreditCents(env, 'buyer', true)).cents, 40000);
});

test('current-payment state: genuine dispute against another customer payment stays isolated', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 const paidAt = Math.floor(Date.now() / 1000);
 db.exec("INSERT INTO leads(id,created_at,name,email,status) VALUES('other','2020','Other','other@example.test','new')");
 await updateLeadPaidState(env, 'other', paidAt, 40000, 'pi_other');
 seedLegacyPair(db);
 await okDispute(env, 'evt_other_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_other', pi: 'pi_other', chargeId: 'ch_other' });
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='other'").get() }, { status: 'disputed', dispute_open: 1 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'other', true), { cents: 0, ambiguous: true, suspended: true });
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'paid', dispute_open: 0 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 40000, ambiguous: false });
 assert.deepEqual(db.prepare('select source_id, amount_cents from revenue order by source_id').all().map(r => ({ ...r })), [
  { source_id: 'evt_old_open', amount_cents: -40000 }, { source_id: 'evt_old_won', amount_cents: 40000 },
 ]);
 assert.deepEqual(db.prepare('select event_id, payment_intent_id, outcome from dispute_reconciliation').all().map(r => ({ ...r })), [
  { event_id: 'evt_other_open', payment_intent_id: 'pi_other', outcome: 'opened' },
 ]);
 await okDispute(env, 'evt_other_win', 'charge.dispute.closed', 'won', { disputeId: 'dp_other', pi: 'pi_other', chargeId: 'ch_other' });
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='other'").get() }, { status: 'paid', dispute_open: 0 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'other', true), { cents: 40000, ambiguous: false });
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 40000, ambiguous: false });
 assert.deepEqual(db.prepare('select source_id from revenue order by source_id').all().map(r => r.source_id), ['evt_old_open', 'evt_old_won']);
 assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n, 2);
});

test('current-payment state: multiple disputes against the same payment stay restricted until all close', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 await okDispute(env, 'evt_multi_a_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_multi_a', amount: 10000 });
 await okDispute(env, 'evt_multi_b_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_multi_b', amount: 40000 });
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'disputed', dispute_open: 1 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 0, ambiguous: true, suspended: true });
 await okDispute(env, 'evt_multi_a_lost', 'charge.dispute.closed', 'lost', { disputeId: 'dp_multi_a', amount: 10000 });
 assert.deepEqual({ ...db.prepare("select status, dispute_open, refunded_amount_cents from leads where id='buyer'").get() }, {
  status: 'disputed', dispute_open: 1, refunded_amount_cents: 10000,
 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 0, ambiguous: true, suspended: true });
 await okDispute(env, 'evt_multi_b_won', 'charge.dispute.closed', 'won', { disputeId: 'dp_multi_b', amount: 40000 });
 assert.deepEqual({ ...db.prepare("select status, dispute_open, refunded_amount_cents from leads where id='buyer'").get() }, {
  status: 'paid', dispute_open: 0, refunded_amount_cents: 10000,
 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 30000, ambiguous: false });
 assert.equal(db.prepare('select count(*) n from dispute_closures').get().n, 2);
 assert.deepEqual(db.prepare('select dispute_id, status from payment_disputes order by dispute_id').all().map(r => ({ ...r })), [
  { dispute_id: 'dp_multi_a', status: 'lost' }, { dispute_id: 'dp_multi_b', status: 'won' },
 ]);
 assert.deepEqual(db.prepare('select source_id, amount_cents from revenue order by source_id').all().map(r => ({ ...r })), [
  { source_id: 'dispute:dp_multi_a:opened', amount_cents: -10000 },
  { source_id: 'dispute:dp_multi_b:opened', amount_cents: -40000 },
  { source_id: 'dispute:dp_multi_b:won', amount_cents: 40000 },
 ]);
});

test('current-payment state: ambiguous historical movement with an active provider dispute restricts credit', async t => {
 const env = await creditFixture(), db = env.DB.raw;
 seedLegacyPair(db);
 env.STRIPE_API_KEY = 'synthetic';
 let providerPath = '';
 t.mock.method(globalThis, 'fetch', async url => {
  providerPath = new URL(String(url)).pathname;
  return Response.json({ id: 'dp_provider', status: 'needs_response', amount: 40000, charge: { id: 'ch_credit', payment_intent: 'pi_credit' } });
 });
 await okDispute(env, 'evt_provider_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_provider' });
 assert.equal(providerPath, '/v1/disputes/dp_provider');
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'disputed', dispute_open: 1 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 0, ambiguous: true, suspended: true });
 assert.deepEqual(db.prepare('select source_id from revenue order by source_id').all().map(r => r.source_id), ['evt_old_open', 'evt_old_won']);
 assert.deepEqual(db.prepare('select event_id, outcome, candidate_count from dispute_reconciliation').all().map(r => ({ ...r })), [
  { event_id: 'evt_provider_open', outcome: 'opened', candidate_count: 1 },
 ]);
 await okDispute(env, 'evt_provider_win', 'charge.dispute.closed', 'won', { disputeId: 'dp_provider' });
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'paid', dispute_open: 0 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 40000, ambiguous: false });
 assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n, 2);
 assert.equal(db.prepare('select count(*) n from revenue').get().n, 2);
});

test('current-payment state: reconciliation failure on closure retains applied state and retries', async () => {
 const env = await creditFixture(), db = env.DB.raw;
 seedLegacyPair(db);
 await okDispute(env, 'evt_close_open', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_close' });
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'disputed', dispute_open: 1 });
 db.exec("CREATE TRIGGER abort_close_recon BEFORE INSERT ON dispute_reconciliation WHEN NEW.event_id='evt_close_fail' BEGIN SELECT RAISE(ABORT,'fail_close_recon'); END;");
 let failed;
 try { const res = await sendWebhook(env, makeDispute('evt_close_fail', 'charge.dispute.closed', 'won', { disputeId: 'dp_close' })); failed = res.status; }
 catch (e) { assert.match(String(e), /fail_close_recon/); failed = 500; }
 assert.equal(failed, 500);
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'paid', dispute_open: 0 });
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 40000, ambiguous: false });
 assert.equal(db.prepare("select count(*) n from dispute_reconciliation where event_id='evt_close_fail'").get().n, 0);
 assert.equal(db.prepare("select count(*) n from dispute_closures where dispute_id='dp_close'").get().n, 1);
 db.exec('DROP TRIGGER abort_close_recon');
 await okDispute(env, 'evt_close_fail', 'charge.dispute.closed', 'won', { disputeId: 'dp_close' });
 assert.deepEqual({ ...db.prepare("select status, dispute_open from leads where id='buyer'").get() }, { status: 'paid', dispute_open: 0 });
 assert.equal(db.prepare("select count(*) n from dispute_reconciliation where event_id='evt_close_fail'").get().n, 1);
 assert.equal(db.prepare("select count(*) n from dispute_closures where dispute_id='dp_close'").get().n, 1);
 assert.equal(db.prepare('select count(*) n from revenue').get().n, 2);
 assert.deepEqual(await resolveSessionCreditCents(env, 'buyer', true), { cents: 40000, ambiguous: false });
});

// ---------------------------------------------------------------
// Provider failure resilience: timeouts, malformed, missing, mismatch.
// ---------------------------------------------------------------
test('provider failure: timeout during lookup does not block closure recording', async t => {
 const env = await creditFixture(), db = env.DB.raw;
 env.STRIPE_API_KEY = 'synthetic';
 t.mock.method(globalThis, 'fetch', async () => new Promise(resolve => setTimeout(() => resolve(new Response('timeout', { status: 504 })), 100)));
 await okDispute(env, 'evt_timeout', 'charge.dispute.closed', 'lost', { disputeId: 'dp_timeout' });
 assert.equal(db.prepare("select status from leads where id='buyer'").get().status, 'refunded');
});

test('provider failure: Stripe API lookup failures are logged and do not block handler', async t => {
 const env = await creditFixture(), db = env.DB.raw;
 env.STRIPE_API_KEY = 'synthetic';
 t.mock.method(globalThis, 'fetch', async () => Response.error());
 await okDispute(env, 'evt_fail_lookup', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_fail' });
 assert.equal(db.prepare("select status from leads where id='buyer'").get().status, 'disputed');
 assert.equal(db.prepare('select count(*) n from dispute_reconciliation').get().n, 0);
});

test('provider failure: malformed provider response is ignored', async t => {
 const env = await creditFixture(), db = env.DB.raw;
 env.STRIPE_API_KEY = 'synthetic';
 t.mock.method(globalThis, 'fetch', async () => new Response('invalid-json', { status: 200 }));
 await okDispute(env, 'evt_malformed', 'charge.dispute.created', 'needs_response', { disputeId: 'dp_malformed' });
 assert.equal(db.prepare("select status from leads where id='buyer'").get().status, 'disputed');
});
test('independent warning',async()=>{
const env=await creditFixture();
await okDispute(env,'evt_w1','charge.dispute.created','warning_needs_response',{disputeId:'dp_warn'});
await okDispute(env,'evt_w2','charge.dispute.closed','warning_closed',{disputeId:'dp_warn'});
assert.equal(env.DB.raw.prepare('select coalesce(sum(amount_cents),0) n from revenue').get().n,0);
});
test('independent historical open',async()=>{
const env=await creditFixture();
env.DB.raw.exec("UPDATE leads SET status='disputed',dispute_open=1 WHERE id='buyer'");
await okDispute(env,'evt_b','charge.dispute.closed','won',{disputeId:'dp_other',amount:10000});
assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,0);
});

test('inquiry escalation debits once and a win balances it', async () => {
  const env = await creditFixture(), db = env.DB.raw;
  const send = (id, phase, status) => okDispute(env, id, 'charge.dispute.' + phase, status, {disputeId:'dp_escalation'});
  await send('evt_warning', 'created', 'warning_needs_response');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM revenue').get().n, 0);
  assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,40000);
  await send('evt_open', 'updated', 'needs_response');
  await send('evt_review', 'updated', 'under_review');
  assert.equal(db.prepare('SELECT SUM(amount_cents) n FROM revenue').get().n,-40000);
  assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,0);
  await send('evt_win', 'closed', 'won');
  assert.equal(db.prepare('SELECT SUM(amount_cents) n FROM revenue').get().n,0);
  assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,40000);
});

test('0028 preserves historical hold through a new open and win', async () => {
  const env = await creditFixture(), db = env.DB.raw;
  db.exec("UPDATE leads SET status='disputed',dispute_open=1 WHERE id='buyer'");
  db.exec(readFileSync(new URL('../migrations/0028_unresolved_disputes.sql', import.meta.url),'utf8'));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payment_disputes WHERE dispute_id='local:unresolved'").get().n,1);
  await okDispute(env,'evt_new','charge.dispute.created','needs_response',{disputeId:'dp_new'});
  await okDispute(env,'evt_win','charge.dispute.closed','won',{disputeId:'dp_new'});
  assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,0);
  assert.equal((await triggerFinal(env)).status,409);
});
test('independent mixed upgrade',async()=>{
const env=await creditFixture(),db=env.DB.raw;
db.exec("DROP TRIGGER preserve_unidentified_dispute; UPDATE leads SET status='disputed',dispute_open=1 WHERE id='buyer'");
await okDispute(env,'evt_b1','charge.dispute.created','needs_response',{disputeId:'dp_other',amount:10000});
db.exec(readFileSync(new URL('../migrations/0028_unresolved_disputes.sql',import.meta.url),'utf8'));
await okDispute(env,'evt_b2','charge.dispute.closed','won',{disputeId:'dp_other',amount:10000});
assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,0);
});
test('independent status only upgrade',async()=>{
const env=await creditFixture(),db=env.DB.raw;
db.exec("UPDATE leads SET status='disputed',dispute_open=0 WHERE id='buyer'");
db.exec(readFileSync(new URL('../migrations/0028_unresolved_disputes.sql',import.meta.url),'utf8'));
assert.equal((await resolveSessionCreditCents(env,'buyer',true)).cents,0);
});

// ---------------------------------------------------------------------------
// CREDIT CONSUMER CENSUS (preventive control, 2026-12-17). The fix phase
// replaced the unsafe $400 session-credit fallback with
// resolveSessionCreditCents, whose { cents, ambiguous } contract is only
// safe if EVERY consumer honors the ambiguous leg (a paid state with no
// verified amount must never be turned into a quoted balance). The
// original census of consumers was manual; this test re-derives it from
// source on every run: it walks src/, finds every call site, and asserts
// (a) the result's .ambiguous is consulted after the call, and (b) the
// consumer is registered below with the handling pattern the fix
// established for it. A new consumer, a deleted handling, or a stale
// registry entry fails the suite. (Proven against the original class:
// with billing.js's 409 refusal removed in a scratch copy, this census
// fails naming that consumer — see the fix-phase RECORD.md.)
test('credit census: every resolveSessionCreditCents consumer in src handles the ambiguous result', () => {
  const srcRoot = new URL('../src/', import.meta.url);
  const files = [];
  const walk = (dirUrl, prefix) => {
    for (const entry of readdirSync(dirUrl, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(new URL(`${entry.name}/`, dirUrl), rel);
      else if (entry.name.endsWith('.js')) files.push(rel);
    }
  };
  walk(srcRoot, '');
  assert.ok(files.length > 0, 'credit census: no source files found under src/ — the census cannot run');

  // The definition site is excluded by construction, and the exclusion
  // is verified rather than assumed: email.js must still hold the
  // definition, and any future CALL inside email.js would surface as
  // an unregistered consumer below.
  const definition = readFileSync(new URL('lib/email.js', srcRoot), 'utf8');
  assert.match(definition, /async function resolveSessionCreditCents\(/, 'credit census: definition not found in lib/email.js');

  // Registered consumers and the handling pattern each must carry
  // after its call site. Registration is the discipline: a consumer
  // that appears without an entry here fails by name.
  const EXPECTED = {
    'lib/billing.js': { label: 'final invoice refuses 409 on ambiguity', patterns: [/409/] },
    'lib/automations.js': { label: 'unbilled-final notify skips and logs on ambiguity', patterns: [/skipped/] },
    'lib/booking.js': { label: 'booking footer states the amount is not on record instead of inventing one', patterns: [/not on record/] },
  };

  const consumers = new Map();
  for (const rel of files) {
    if (rel === 'lib/email.js') continue;
    const text = readFileSync(new URL(rel, srcRoot), 'utf8');
    const callRe = /resolveSessionCreditCents\s*\(/g;
    let m;
    while ((m = callRe.exec(text)) !== null) {
      const before = text.slice(Math.max(0, m.index - 120), m.index);
      const assign = before.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*await\s*$/);
      assert.ok(assign, `credit census: call site in ${rel} does not assign the result to a variable — register its shape explicitly`);
      const varName = assign[1];
      const after = text.slice(m.index);
      assert.ok(
        new RegExp(`\\b${varName}\\.ambiguous\\b`).test(after),
        `credit census: ${rel} calls resolveSessionCreditCents but never consults ${varName}.ambiguous — the ambiguous leg (paid state, no verified amount) would flow into a quoted balance`
      );
      if (!consumers.has(rel)) consumers.set(rel, []);
      consumers.get(rel).push({ varName, after });
    }
  }

  assert.ok(consumers.size > 0, 'credit census: zero consumers found — the census is not reading the tree it claims to census');
  for (const rel of consumers.keys()) {
    assert.ok(
      Object.hasOwn(EXPECTED, rel),
      `credit census: unregistered consumer ${rel} — register the handling pattern the fix established for it in this test`
    );
  }
  for (const [rel, spec] of Object.entries(EXPECTED)) {
    const sites = consumers.get(rel);
    assert.ok(sites, `credit census: registered consumer ${rel} no longer calls resolveSessionCreditCents — stale registry entry`);
    for (const { after } of sites) {
      for (const pattern of spec.patterns) {
        assert.ok(pattern.test(after), `credit census: ${rel} is missing its registered handling pattern (${spec.label}; expected ${pattern} after the call site)`);
      }
    }
  }
});
