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
const { handleUnbilledFinalSweep } = await import('../src/lib/automations.js');
const { persistPaymentEmails, dispatchEmailOutbox } = await import('../src/lib/outbox.js');
const { processEmailMessage, tiktokTrack, updateLeadPaidState } = await import('../src/lib/email.js');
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
    ctx: { waitUntil: promise => tasks.push(promise) },
  };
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
};

test('concurrent quiz submissions persist one lead and publish one confirmation and CRM event', async () => {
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

test('contact submissions notify the owner; test-mode quiz leads stay silent', async () => {
  const env = environment();
  env.NOTIFICATION_EMAIL = 'owner@example.test';
  const res = await postContact(env, {
    name: 'Fixture Contact', email: 'contact@example.test', business_name: 'Fixture Kitchen',
    message: 'A perfectly ordinary enquiry about a website.',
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

test('contact intake preserves legacy callers and rejects unkeyed standalone submissions', async () => {
  const env = environment();
  assert.equal((await postContact(env, { ...quizRequest, submit_key: undefined })).status, 422);
  const legacy = await postContact(env, { ...quizRequest, source: 'front-door-check', submit_key: undefined });
  assert.equal(legacy.status, 201);
  assert.equal(env.DB.raw.prepare('SELECT source FROM leads').get().source, 'front-door-check');
  await Promise.all(env.tasks);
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
  const context = { window, location: window.location, document, URLSearchParams, crypto, fetch };
  runInNewContext(readFileSync(new URL('../public/js/instrument.js', import.meta.url), 'utf8'), context);
  const inline = [...html.matchAll(/<script>([\s\S]+?)<\/script>/g)].map(m => m[1]).find(s => s.includes('var QUESTIONS'));
  runInNewContext(inline, context);
  nodes.get('f-name').value = quizRequest.name;
  nodes.get('f-biz').value = quizRequest.business_name;
  nodes.get('f-email').value = quizRequest.email;
  context.picked.push(...context.QUESTIONS.map(q => q.a[0][0]));
  context.total = 10;
  return { nodes, window, submit: () => nodes.get('quiz-request').onsubmit({ preventDefault() {} }) };
}

test('quiz retains answers across storage failure and lost receipt, confirming only one persisted lead', async () => {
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
||||||| test-runtime.base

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

test('welcome drip: a terminally failed step is settled, a transiently failed step stays eligible', async () => {
  const { runLeadAutomations } = await import('../src/lib/automations.js');
  const env = environment();
  const tenDaysAgo = new Date(Date.now() - 10 * 86400 * 1000).toISOString();
  const dripFor = (leadId) => env.queued.filter((j) => j.lead_id === leadId && String(j.template || '').startsWith('welcome-'));
  const mkLead = (id) => env.DB.raw.prepare(`INSERT INTO leads (id, created_at, name, email, status) VALUES (?, ?, 'Drip', ?, 'new')`).run(id, tenDaysAgo, `${id}@example.test`);
  const mkFailed = (id, leadId, template, error) => {
    env.DB.raw.prepare(`INSERT INTO emails_sent (id, to_email, template, status, metadata) VALUES (?, ?, ?, 'failed', ?)`).run(`${id}-sent`, `${leadId}@example.test`, template, JSON.stringify({ lead_id: leadId }));
    env.DB.raw.prepare(`INSERT INTO email_log (id, lead_id, type, status, error) VALUES (?, ?, ?, 'failed', ?)`).run(`${id}-log`, leadId, template, error);
  };
  mkLead('lead-term');
  mkFailed('t1', 'lead-term', 'welcome-1.html', 'resend_422');
  mkFailed('t2', 'lead-term', 'welcome-2.html', 'resend_422');
  mkFailed('t3', 'lead-term', 'welcome-3.html', 'resend_422');
  mkLead('lead-trans');
  mkFailed('x1', 'lead-trans', 'welcome-1.html', 'resend_500');
  mkLead('lead-clean');
  await runLeadAutomations(env);
  assert.equal(dripFor('lead-term').length, 0, 'terminally failed steps are never re-enqueued');
  assert.equal(dripFor('lead-trans').filter((j) => j.template === 'welcome-1.html').length, 1, 'a transient failure does not suppress the step');
  assert.equal(dripFor('lead-clean').filter((j) => j.template === 'welcome-1.html').length, 1, 'an untouched lead still receives the drip');
});
