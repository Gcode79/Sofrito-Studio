// /api/checkout-status must not return the payer's name or email.
// Drives the real worker fetch() with a stubbed Stripe API and a DB row that
// holds a name and email, then asserts neither reaches the response.
// Run from pivot-site/:
//   node --import ./tests/html-loader.mjs --test tests/checkout-status-minimal.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

import worker from '../src/worker.js';

const SESSION = 'cs_test_a1b2c3d4e5f6';
const PAYER_EMAIL = 'payer.seeded@example.test';
const PAYER_NAME = 'Seeded Payer';

function fakeEnv() {
  const kv = new Map();
  return {
    STRIPE_API_KEY: 'sk_test_placeholder_not_real',
    SITE_URL: 'https://sofritostudio.com',
    CONFIG: {
      async get(k) { return kv.has(k) ? kv.get(k) : null; },
      async put(k, v) { kv.set(k, String(v)); },
    },
    DB: {
      prepare() {
        return {
          bind() {
            return {
              // Would return the payer's identity if the handler still looked it up.
              first: async () => ({ name: PAYER_NAME, email: PAYER_EMAIL }),
              run: async () => ({ success: true }),
            };
          },
          first: async () => ({ name: PAYER_NAME, email: PAYER_EMAIL }),
          all: async () => ({ results: [] }),
        };
      },
    },
  };
}

let stripeSession = null;
function stubStripe() {
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://api.stripe.com/')) {
      return { ok: true, status: 200, json: async () => stripeSession };
    }
    throw new Error(`unexpected network call in test: ${url}`);
  };
}

async function post(body) {
  const req = new Request('https://sofritostudio.com/api/checkout-status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7' },
    body: JSON.stringify(body),
  });
  const res = await worker.fetch(req, fakeEnv(), { waitUntil() {} });
  return { status: res.status, text: await res.text() };
}

test('paid session returns only the paid state: no name, no email, no amount', async () => {
  stubStripe();
  stripeSession = {
    id: SESSION,
    payment_status: 'paid',
    status: 'complete',
    customer_details: { name: PAYER_NAME, email: PAYER_EMAIL },
    customer_email: PAYER_EMAIL,
    amount_total: 40000,
    metadata: { lead_id: 'lead_seeded_1' },
  };
  const { status, text } = await post({ session_id: SESSION });
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(text), { status: 'paid' });
  assert.ok(!text.includes(PAYER_EMAIL), 'email must not appear anywhere in the response');
  assert.ok(!text.includes(PAYER_NAME), 'name must not appear anywhere in the response');
  assert.ok(!text.includes('40000'), 'amount must not appear in the response');
});

test('open session still returns the resume URL and nothing else', async () => {
  stubStripe();
  stripeSession = { id: SESSION, payment_status: 'unpaid', status: 'open', url: 'https://checkout.stripe.com/c/pay/seeded' };
  const { status, text } = await post({ session_id: SESSION });
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(text), { status: 'requires_action', checkout_url: 'https://checkout.stripe.com/c/pay/seeded' });
});

test('malformed session id is rejected before any Stripe call', async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error('should not call'); };
  const { status, text } = await post({ session_id: 'not-a-session' });
  assert.equal(status, 400);
  assert.deepEqual(JSON.parse(text), { status: 'unknown' });
  assert.equal(called, false);
});
