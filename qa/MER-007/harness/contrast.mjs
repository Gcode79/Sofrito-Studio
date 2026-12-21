// WCAG 2.x contrast engine for MER-007 verification. Pure math + pair evaluation.
// Relative luminance per WCAG 2.2 relative-luminance formula; ratio = (L1+0.05)/(L2+0.05).

export function parseColor(input) {
  if (typeof input !== 'string') return null;
  const s = input.trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{6})$/);
  if (m) {
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  m = s.match(/^#([0-9a-f]{3})$/);
  if (m) {
    const [r, g, b] = m[1].split('').map((c) => parseInt(c + c, 16));
    return { r, g, b, a: 1 };
  }
  m = s.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,/\s]+([\d.]+%?))?\s*\)$/);
  if (m) {
    let a = 1;
    if (m[4] !== undefined) a = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: +m[1], g: +m[2], b: +m[3], a };
  }
  return null;
}

function channelLin(v) {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance({ r, g, b }) {
  return 0.2126 * channelLin(r) + 0.7152 * channelLin(g) + 0.0722 * channelLin(b);
}

// Composite fg (with alpha) over an opaque bg; returns opaque color.
export function composite(fg, bg) {
  const a = fg.a === undefined ? 1 : fg.a;
  if (a >= 1) return { r: fg.r, g: fg.g, b: fg.b, a: 1 };
  return {
    r: Math.round(fg.r * a + bg.r * (1 - a)),
    g: Math.round(fg.g * a + bg.g * (1 - a)),
    b: Math.round(fg.b * a + bg.b * (1 - a)),
    a: 1,
  };
}

export function contrastRatio(fg, bg) {
  const f = parseColor(typeof fg === 'string' ? fg : rgbString(fg));
  const b = parseColor(typeof bg === 'string' ? bg : rgbString(bg));
  if (!f || !b) return null;
  const opaqueBg = { r: b.r, g: b.g, b: b.b, a: 1 };
  const opaqueFg = composite({ ...f, a: f.a === undefined ? 1 : f.a }, opaqueBg);
  const l1 = relativeLuminance(opaqueFg);
  const l2 = relativeLuminance(opaqueBg);
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

export function rgbString(c) {
  return `rgb(${c.r}, ${c.g}, ${c.b})`;
}

export function hexString(c) {
  const h = (v) => v.toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`.toUpperCase();
}

// WCAG 2.2 AA thresholds. Large text = >=24px normal, or >=18.66px bold (14pt bold).
export function requiredRatio({ fontSizePx, fontWeight }) {
  const bold = typeof fontWeight === 'number' ? fontWeight >= 700 : /bold|[7-9]00/.test(String(fontWeight));
  const large = fontSizePx >= 24 || (bold && fontSizePx >= 18.66);
  return { required: large ? 3.0 : 4.5, large };
}

export function evaluatePair(name, fg, bg, meta = {}) {
  const ratio = contrastRatio(fg, bg);
  const { required, large } = requiredRatio(meta);
  return {
    name,
    fg: typeof fg === 'string' ? fg : hexString(fg),
    bg: typeof bg === 'string' ? bg : hexString(bg),
    ratio: ratio === null ? null : Math.round(ratio * 100) / 100,
    required,
    largeText: large,
    pass: ratio !== null && ratio >= required,
  };
}

// CLI: node contrast.mjs  -> evaluates the recorded MER-007 audit pairs + candidates.
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('contrast.mjs')) {
  const recorded = [
    ['#EA580C vs #FFFFFF (original quiz button)', '#EA580C', '#FFFFFF', 3.56],
    ['#E4572E vs #FFFFFF (recorded achiote pair)', '#E4572E', '#FFFFFF', 3.68],
    ['#16A34A vs #FFFFFF (recorded green pair)', '#16A34A', '#FFFFFF', 3.30],
    ['#C2410C vs #FFFFFF (remediation shade)', '#C2410C', '#FFFFFF', 5.18],
  ];
  const out = { recorded, recomputed: [], quizPageCurrent: [], quizPageCandidate: [] };
  for (const [name, fg, bg, recordedValue] of recorded) {
    const r = contrastRatio(fg, bg);
    out.recomputed.push({ name, computed: Math.round(r * 100) / 100, recordedApprox: recordedValue, matches: Math.abs(r - recordedValue) < 0.02 });
  }
  // quiz.html current state (cream #FBF3E4 body, paper #FFFDF7 card, white button text)
  const quizCurrent = [
    ['.start-btn text: #FFFFFF on --achiote #E4572E', '#FFFFFF', '#E4572E', { fontSizePx: 17, fontWeight: 700 }],
    ['.next text: #FFFFFF on --achiote #E4572E', '#FFFFFF', '#E4572E', { fontSizePx: 17, fontWeight: 700 }],
    ['.kicker: --achiote #E4572E on --paper #FFFDF7', '#E4572E', '#FFFDF7', { fontSizePx: 12, fontWeight: 700 }],
    ['.brand span: --achiote #E4572E on --cream #FBF3E4', '#E4572E', '#FBF3E4', { fontSizePx: 13, fontWeight: 700 }],
    ['.score: --achiote #E4572E on --paper #FFFDF7', '#E4572E', '#FFFDF7', { fontSizePx: 15, fontWeight: 700 }],
    ['.send text: #FFFFFF on --green #2E5B34', '#FFFFFF', '#2E5B34', { fontSizePx: 17, fontWeight: 700 }],
    ['.big em (display): --achiote #E4572E on --cream #FBF3E4', '#E4572E', '#FBF3E4', { fontSizePx: 44, fontWeight: 400 }],
    ['body links: --green #2E5B34 on --cream #FBF3E4', '#2E5B34', '#FBF3E4', { fontSizePx: 16, fontWeight: 400 }],
  ];
  for (const [name, fg, bg, meta] of quizCurrent) out.quizPageCurrent.push(evaluatePair(name, fg, bg, meta));
  // Candidate darkened-achiote fix (same hue family, AA-compliant)
  const CAND = '#B0421F';
  const quizCandidate = [
    [`.start-btn/.next text: #FFFFFF on candidate ${CAND}`, '#FFFFFF', CAND, { fontSizePx: 17, fontWeight: 700 }],
    [`.kicker/.score: ${CAND} on --paper #FFFDF7`, CAND, '#FFFDF7', { fontSizePx: 12, fontWeight: 700 }],
    [`.brand span: ${CAND} on --cream #FBF3E4`, CAND, '#FBF3E4', { fontSizePx: 13, fontWeight: 700 }],
  ];
  for (const [name, fg, bg, meta] of quizCandidate) out.quizPageCandidate.push(evaluatePair(name, fg, bg, meta));
  console.log(JSON.stringify(out, null, 2));
}