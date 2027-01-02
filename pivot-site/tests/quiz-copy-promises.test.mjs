// G1 copy guard: the quiz promises only what runs. The owner replies within one
// business day; no arrival or delivery-time promise for an audit email that does
// not exist yet. Static check over the customer-facing pages.
//
// Run from pivot-site/:
//   node --import ./tests/html-loader.mjs --test tests/quiz-copy-promises.test.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const page = (p) => readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');
const FORBIDDEN = [
  /on its way/i,
  /keep an eye on that inbox/i,
  /goes to "\+email\+"/,
  /get the free audit/i,
  /where the audit goes/i,
  /audit is sent there/i,
  /audit request was received/i,
];

for (const p of ['index.html', 'quiz.html']) {
  test(`${p}: no audit-arrival or delivery-time promise remains`, () => {
    const html = page(p);
    for (const re of FORBIDDEN) assert.equal(re.test(html), false, `${p} still matches ${re}`);
  });
}

test('quiz success copy states the one-business-day reply', () => {
  assert.match(page('quiz.html'), /We'll reply within one business day/);
});

test('homepage quiz status copy states the one-business-day reply (sent and already-sent)', () => {
  const html = page('index.html');
  assert.match(html, /Sent \\u2014 we'll reply within one business day/);
  assert.match(html, /Already received \\u2014 we'll reply within one business day/);
  assert.match(html, /Your answers are in\. We'll reply to "\+email\+" within one business day\./);
});
