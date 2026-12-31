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
