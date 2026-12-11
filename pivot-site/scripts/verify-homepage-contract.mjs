// ============================================================
// Sofrito Studio — homepage content contract (deterministic)
//
// Pins the released Option B portfolio section (PILOT-20261108-01,
// released 2026-11-09 at bd8e265b) as a source contract over
// public/index.html — no network, no rendering:
//
//   * the section heading "Built. Not Promised." and the
//     qualifier "Selected In-House Builds";
//   * exactly four portfolio cards, in the locked order
//     Mise Portal / Impossible Interiors / Cleanish / Sinceretoons,
//     each linking to its venture's canonical destination;
//   * the exact scope footnote, verbatim;
//   * the fictional demo cards (Smoke & Steel, Mama's Sofrito,
//     Cocina de Fuego) absent from the homepage, and no /demos/
//     links on it;
//   * separately: the three banked demo pages still exist on disk
//     (unlinked, never deleted).
// ============================================================
import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

const EXPECTED_CARDS = [
  ['Mise Portal', 'https://miseportal.com'],
  ['Impossible Interiors', 'https://ii.sofritostudio.com'],
  ['Cleanish', 'https://cleanish.pages.dev'],
  ['Sinceretoons', 'https://sinceretoons.pages.dev'],
];
const FOOTNOTE =
  'These in-house projects demonstrate our design and development work. ' +
  'Their scope varies; they are not examples of the $997 sprint package.';

test('heading and qualifier are present', () => {
  assert.ok(html.includes('<h2 class="pf-h2">Built. Not Promised.</h2>'), 'section heading');
  assert.ok(html.includes('Selected In-House Builds'), 'qualifier line');
});

test('four portfolio cards in the locked order with the locked destinations', () => {
  const names = [...html.matchAll(/pf-name">([^<]+)/g)].map(m => m[1]);
  assert.deepEqual(names, EXPECTED_CARDS.map(c => c[0]), 'card order');
  const hrefs = [...html.matchAll(/class="pf-link" href="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(hrefs, EXPECTED_CARDS.map(c => c[1]), 'card destinations');
});

test('the exact scope footnote is present verbatim', () => {
  assert.ok(html.includes(FOOTNOTE), 'footnote must match the locked wording exactly');
});

test('fictional demo cards and demo links are absent from the homepage', () => {
  for (const fictional of ['Smoke &amp; Steel', 'Smoke & Steel', "Mama's Sofrito", 'Mama&rsquo;s Sofrito', 'Cocina de Fuego']) {
    assert.ok(!html.includes(fictional), `fictional card must not appear: ${fictional}`);
  }
  assert.ok(!html.includes('/demos/'), 'homepage must not link the banked demo pages');
});

test('the banked demo pages still exist (unlinked, never deleted)', () => {
  for (const page of ['smoke-and-steel.html', 'mamas-sofrito.html', 'cocina-de-fuego.html']) {
    assert.ok(existsSync(new URL(`../public/demos/${page}`, import.meta.url)), `missing demo page ${page}`);
  }
});
