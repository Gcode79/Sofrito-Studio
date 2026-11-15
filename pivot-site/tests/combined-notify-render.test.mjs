// Combined-candidate test (owner-directed Fix 3 extra) — the owner notify
// email RENDERED on the combined tree (Fix 2 registry + Fix 3 template):
// applicant text must be HTML-escaped by the template engine's existing
// convention, and fit_reason / message must render as distinct segments.
//
// Run from pivot-site: node --import ./tests/html-loader.mjs --test tests/combined-notify-render.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { processEmailMessage } from '../src/lib/email.js';

function makeFakeDb() {
  return {
    prepare() {
      return {
        bind() {
          return { first: async () => null, run: async () => ({ success: true, meta: { changes: 1 } }) };
        },
      };
    },
    async batch() {
      return [];
    },
  };
}

test('rendered notify: message is escaped, both answers render as distinct segments', async () => {
  const kv = new Map();
  const env = {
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
    RESEND_API_KEY: 'test-resend-key-not-real',
    RESEND_FROM: 'hello@sofritostudio.com',
    RESEND_FROM_NAME: 'Sofrito Studio',
  };

  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'fixture-id' }) };
  };

  const app = {
    id: 'founding_renderfixture1',
    created_at: '2026-11-14T12:00:00.000Z',
    name: 'Render Fixture',
    email: 'render@example.test',
    phone: '+1 555 010 9999',
    business_name: 'Render Foods',
    business_type: 'Food Truck',
    showcase_link: 'https://instagram.com/renderfixture',
    fit_reason: 'FIT-RENDER-9',
    message: '<b>MSG-HTML-7</b><script>alert(1)</script>',
  };

  try {
    await processEmailMessage(env, {
      kind: 'email',
      to: 'owner@example.test',
      template: 'founding-application-notify.html',
      subject: 'New founding application: Render Fixture — Render Foods',
      data: { app },
      lead_id: app.id,
    });
  } finally {
    globalThis.fetch = realFetch;
  }

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  const sent = JSON.parse(calls[0].init.body);
  const html = sent.html;

  // Escaping: the applicant's markup arrives escaped, never raw.
  assert.ok(html.includes('&lt;b&gt;MSG-HTML-7&lt;/b&gt;'), 'message must render HTML-escaped');
  assert.ok(!html.includes('<script>alert(1)</script>'), 'raw script must not appear');
  assert.ok(!html.includes('<b>MSG-HTML-7</b>'), 'raw bold markup must not appear');

  // Distinct segments: fit answer and message in separate labeled blocks.
  assert.ok(html.includes('FIT-RENDER-9'));
  assert.ok(html.includes('Anything else:'));
  assert.ok(html.indexOf("Why they're a fit:") < html.indexOf('Anything else:'));
  assert.ok(html.indexOf('Anything else:') < html.indexOf('&lt;b&gt;MSG-HTML-7&lt;/b&gt;'));
});
