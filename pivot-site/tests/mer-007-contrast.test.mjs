// MER-007 regression guard: contrast of audited text/background pairs and the
// closed application dialog must not be keyboard- or screen-reader-reachable.
// Reads the shipped CSS/HTML directly so a future edit cannot silently reintroduce
// a failing pair. WCAG 2.x relative-luminance contrast; AA normal text = 4.5:1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(join(root, rel), 'utf8');

function luminance(hex) {
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const AA = 4.5;

test('light-theme orange text meets AA on the paper background', () => {
  const css = read('public/css/theme.css');
  const m = css.match(/html\.light \.text-orange-400 \{ color: #([0-9a-fA-F]{6});/);
  assert.ok(m, 'light text-orange-400 rule present');
  const ratio = contrast(m[1], 'faf7f2');
  assert.ok(ratio >= AA, `text-orange-400 light = ${ratio.toFixed(2)}:1 on #faf7f2 (need ${AA})`);
});

for (const file of ['src/emails/lead-won.html', 'src/emails/receipt.html']) {
  test(`status banner in ${file} meets AA with white text`, () => {
    const html = read(file);
    const m = html.match(/background:#([0-9a-fA-F]{6});[^"]*color:#FFFFFF/);
    assert.ok(m, 'banner background + white text present');
    const ratio = contrast(m[1], 'FFFFFF');
    assert.ok(ratio >= AA, `banner #${m[1]} = ${ratio.toFixed(2)}:1 with white (need ${AA})`);
  });
}

test('closed application dialog is removed from the accessibility tree and tab order', () => {
  const css = read('public/css/feeling.css');
  for (const sel of ['.fs-scrim', '.fs-card']) {
    const base = css.match(new RegExp(`${sel.replace('.', '\\.')}\\{[^}]*\\}`));
    assert.ok(base, `${sel} base rule present`);
    assert.match(base[0], /visibility:hidden/, `${sel} must be visibility:hidden when closed`);
    const open = css.match(new RegExp(`${sel.replace('.', '\\.')}\\.open\\{[^}]*\\}`));
    assert.ok(open, `${sel}.open rule present`);
    assert.match(open[0], /visibility:visible/, `${sel}.open must restore visibility`);
  }
});

// ---- Quiz (public/quiz.html): light cream/paper surfaces -------------------
const quiz = read('public/quiz.html');
const quizVar = name => {
  const m = quiz.match(new RegExp(`--${name}:#([0-9a-fA-F]{6})`));
  assert.ok(m, `--${name} defined`);
  return m[1];
};
const ruleOf = (sel) => {
  const esc = sel.replace(/[.[\]()]/g, '\\$&');
  const m = quiz.match(new RegExp(`${esc}\\{[^}]*\\}`));
  assert.ok(m, `rule ${sel} present`);
  return m[0];
};

test('quiz kicker, score and brand wordmark use ember text that meets AA on paper/cream', () => {
  const ember = quizVar('ember');
  assert.equal(ember.toUpperCase(), 'C2410C', 'ember token is the owner-approved #C2410C');
  for (const [sel, bg] of [['.kicker', 'FFFDF7'], ['.score', 'FFFDF7'], ['.brand span', 'FBF3E4']]) {
    assert.match(ruleOf(sel), /color:var\(--ember\)/, `${sel} uses --ember`);
    const r = contrast(ember, bg);
    assert.ok(r >= AA, `${sel} ember on #${bg} = ${r.toFixed(2)}:1 (need ${AA})`);
  }
});

test('quiz primary buttons: white on ember background meets AA', () => {
  for (const sel of ['.next', '.start-btn']) {
    assert.match(ruleOf(sel), /background:var\(--ember\)/, `${sel} background uses --ember`);
    const r = contrast('FFFFFF', quizVar('ember'));
    assert.ok(r >= AA, `${sel} white on ember = ${r.toFixed(2)}:1 (need ${AA})`);
  }
});

test('quiz desktop headline accent (44px, large text) keeps --achiote at >= 3:1 on cream', () => {
  const r = contrast(quizVar('achiote'), 'FBF3E4');
  assert.ok(r >= 3, `achiote on cream = ${r.toFixed(2)}:1 (large-text minimum 3)`);
  assert.match(ruleOf('.brand-panel .big em'), /color:var\(--achiote\)/);
});

// ---- Demo (public/demos/cocina-de-fuego.html) ------------------------------
const demo = read('public/demos/cocina-de-fuego.html');
const hex = (tokenRe) => { const m = demo.match(tokenRe); return m && m[1]; };

test('demo: no white-on-#e4572e button remains', () => {
  assert.doesNotMatch(demo, /bg-\[#e4572e\][^"]*text-white/, 'white text must not sit on #e4572e');
});

test('demo: CTA buttons use #c2410c with white text (>= AA) and a darker hover', () => {
  const buttons = demo.split('\n').filter(l => /bg-\[#c2410c\][^"]*text-white/.test(l));
  assert.equal(buttons.length, 2, 'both CTA buttons migrated');
  const r = contrast('FFFFFF', 'C2410C');
  assert.ok(r >= AA, `CTA white on c2410c = ${r.toFixed(2)}:1`);
  for (const l of buttons) assert.match(l, /hover:bg-\[#9a3412\]/, 'hover darkened');
  const h = contrast('FFFFFF', '9A3412');
  assert.ok(h >= AA, `hover white on 9a3412 = ${h.toFixed(2)}:1`);
});

test('demo: #e4572e text on the navy body stays (passes AA, so no darkening needed)', () => {
  const r = contrast('E4572E', '0E1526');
  assert.ok(r >= AA, `e4572e on navy 0e1526 = ${r.toFixed(2)}:1`);
  assert.match(demo, /<body class="bg-\[#0e1526\]/, 'demo body is the navy surface this test assumes');
});
