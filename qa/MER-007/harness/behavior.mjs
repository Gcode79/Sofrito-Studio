// MER-007 behavioral verification suite.
// Verifies the four accessibility corrections (4ee9e8b, f6bce2d, a35c58e, 7829d0e)
// at the rendered level: quiz button contrast, light-theme contrast, remaining
// audited pairs, and application-dialog focus/isolation behavior.
// Zero external network: all non-localhost requests are aborted. No real submissions.
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { start } from './server.mjs';
import { contrastRatio, requiredRatio, hexString, evaluatePair } from './contrast.mjs';

const PW_ROOT = 'C:/Users/josho/AppData/Local/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs';
const WORKTREE_PUBLIC = 'C:/Users/josho/AppData/Local/Temp/opencode/sofrito-mer007/pivot-site/public';
const CANDIDATE_CHROMIUM = 'C:/Users/josho/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe';
const SYSTEM_CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 8471;
const BASE = `http://127.0.0.1:${PORT}`;

const results = [];
function record(id, name, pass, details = {}) {
  results.push({ id, name, pass, details });
  const line = `${pass ? 'PASS' : 'FAIL'} [${id}] ${name}${Object.keys(details).length ? ' :: ' + JSON.stringify(details) : ''}`;
  console.log(line);
}

// ---- in-page measurement helpers (injected) ----
const HELPERS = `
  window.__qa = {
    colorOf(el) { return getComputedStyle(el).color; },
    bgOf(el) { return getComputedStyle(el).backgroundColor; },
    fontOf(el) { const s = getComputedStyle(el); return { size: parseFloat(s.fontSize), weight: s.fontWeight }; },
    effectiveBg(el) {
      const stack = [];
      let node = el;
      while (node && node !== document.documentElement) {
        const bg = getComputedStyle(node).backgroundColor;
        const m = bg.match(/rgba?\\(([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:[,/\\s]+([\\d.]+))?\\)/);
        if (m) {
          const a = m[4] === undefined ? 1 : parseFloat(m[4]);
          if (a > 0) stack.push({ r: +m[1], g: +m[2], b: +m[3], a });
          if (a >= 1) break;
        }
        node = node.parentElement;
      }
      let base = { r: 255, g: 255, b: 255, a: 1 };
      const hb = getComputedStyle(document.body).backgroundColor;
      const hm = hb.match(/rgba?\\(([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:[,/\\s]+([\\d.]+))?\\)/);
      if (hm) {
        const a = hm[4] === undefined ? 1 : parseFloat(hm[4]);
        if (a >= 1) base = { r: +hm[1], g: +hm[2], b: +hm[3], a: 1 };
      }
      for (let i = stack.length - 1; i >= 0; i--) {
        const c = stack[i];
        if (c.a >= 1) { base = { r: c.r, g: c.g, b: c.b, a: 1 }; }
        else {
          base = { r: Math.round(c.r * c.a + base.r * (1 - c.a)), g: Math.round(c.g * c.a + base.g * (1 - c.a)), b: Math.round(c.b * c.a + base.b * (1 - c.a)), a: 1 };
        }
      }
      return base;
    },
    measure(selector) {
      const el = document.querySelector(selector);
      if (!el) return null;
      const fg = this.colorOf(el);
      const bg = this.effectiveBg(el);
      const font = this.fontOf(el);
      const parse = (s) => { const m = s.match(/rgba?\\(([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)/); return m ? { r: +m[1], g: +m[2], b: +m[3] } : null; };
      const fgc = parse(fg);
      const lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
      const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
      let ratio = null;
      if (fgc) {
        const l1 = lum(fgc), l2 = lum(bg);
        const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
        ratio = (hi + 0.05) / (lo + 0.05);
      }
      const rect = el.getBoundingClientRect();
      return { fg, fgRaw: fg, bg: 'rgb(' + bg.r + ', ' + bg.g + ', ' + bg.b + ')', font, ratio, visible: rect.width > 0 && rect.height > 0, text: (el.textContent || '').trim().slice(0, 40) };
    },
    focusablesInCard() {
      const card = document.querySelector('.fs-card');
      if (!card) return [];
      return Array.from(card.querySelectorAll('button, input, select, textarea, a[href]')).filter((el) =>
        !el.matches(':disabled') && el.tabIndex >= 0 && el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible'
      );
    },
    activeDesc() {
      const a = document.activeElement;
      if (!a) return 'none';
      const inCard = !!(a.closest && a.closest('.fs-card'));
      return { tag: a.tagName, cls: a.className && String(a.className).slice(0, 60), id: a.id || '', inCard };
    },
    cardState() {
      const card = document.querySelector('.fs-card');
      const scrim = document.querySelector('.fs-scrim');
      return card ? {
        open: card.classList.contains('open'),
        inert: card.inert === true,
        ariaHidden: card.getAttribute('aria-hidden'),
        role: card.getAttribute('role'),
        ariaModal: card.getAttribute('aria-modal'),
        ariaLabel: card.getAttribute('aria-label'),
        scrimAriaHidden: scrim ? scrim.getAttribute('aria-hidden') : null,
      } : null;
    },
    backgroundInertSample() {
      const els = Array.from(document.body.children).filter((el) => !el.matches('script, style, link') && !el.classList.contains('fs-card') && !el.classList.contains('fs-scrim'));
      return els.slice(0, 12).map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 40), inert: el.inert === true }));
    },
  };
`;

async function measure(page, selector) {
  return page.evaluate((sel) => window.__qa.measure(sel), selector);
}

function checkContrast(id, name, m, opts = {}) {
  if (!m) return record(id, name, false, { error: 'element not found' });
  const { required, large } = requiredRatio({ fontSizePx: m.font.size, fontWeight: m.font.weight });
  const ratio = m.ratio === null ? null : Math.round(m.ratio * 100) / 100;
  record(id, name, ratio !== null && ratio >= required, {
    fg: m.fgRaw, bg: m.bg, fontSize: m.font.size, fontWeight: m.font.weight,
    ratio, required, largeText: large, visible: m.visible, text: m.text,
  });
}

async function newPage(browser, opts = {}) {
  const context = await browser.newContext({
    viewport: opts.viewport || { width: 1440, height: 900 },
    reducedMotion: opts.reducedMotion || 'no-preference',
  });
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(BASE)) return route.continue();
    return route.abort(); // block all external network (analytics, Turnstile, fonts)
  });
  const page = await context.newPage();
  const pageErrors = [];
  const resourceIssues = [];
  page.on('pageerror', (err) => pageErrors.push(String(err).slice(0, 200)));
  page.on('requestfailed', (req) => resourceIssues.push({ url: req.url().slice(0, 140), err: req.failure()?.errorText || '?' }));
  page.on('response', (res) => { if (res.status() >= 400) resourceIssues.push({ url: res.url().slice(0, 140), err: 'HTTP ' + res.status() }); });
  await page.addInitScript(HELPERS);
  return { context, page, pageErrors, resourceIssues };
}

// Console hygiene: uncaught page errors are real failures; blocked external
// resources are the expected offline-policy artifact; local 4xx are reported.
function consoleCheck(id, label, pageErrors, resourceIssues) {
  record(id, `${label}: no uncaught page errors`, pageErrors.length === 0, { errors: pageErrors.slice(0, 3) });
  const blockedExternal = resourceIssues.filter((r) => !r.url.startsWith(BASE) && r.err === 'net::ERR_FAILED').length;
  // The static test server does not implement /api/* (Worker-only); those 404s
  // are a harness limitation, handled gracefully by the page. Only non-API
  // local 4xx (missing assets) are real findings.
  const local4xx = resourceIssues.filter((r) => r.url.startsWith(BASE) && String(r.err).startsWith('HTTP ') && !r.url.includes('/api/'));
  const apiNotes = resourceIssues.filter((r) => r.url.startsWith(BASE) && r.url.includes('/api/')).map((r) => r.url.replace(BASE, ''));
  record(`${id}-res`, `${label}: all local static assets resolve`, local4xx.length === 0, { blockedExternalExpected: blockedExternal, localIssues: local4xx.slice(0, 5), apiNotServedByStaticServer: [...new Set(apiNotes)] });
}

// Continue the embedded quiz walk from whatever screen is active to the
// result screen. Handles the already-answered state (next visible,
// answers disabled) without re-clicking start.
async function continueQuizWalk(page) {
  for (let i = 0; i < 12; i++) {
    if (await page.isVisible('#fq-send-btn')) return true;
    const enabled = await page.locator('.fq-answer:not([disabled])').count();
    if (enabled > 0) {
      await page.locator('.fq-answer:not([disabled])').first().click();
      await page.waitForTimeout(90);
    }
    if (await page.isVisible('#fq-next-btn')) {
      await page.click('#fq-next-btn');
      await page.waitForTimeout(120);
    } else {
      return false;
    }
  }
  return await page.isVisible('#fq-send-btn');
}

// ---- Suite A: homepage rendered contrast (dark theme) ----
async function suiteA(browser) {
  const { context, page, pageErrors, resourceIssues } = await newPage(browser);
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);

    // A1: quiz start button (fixed by 4ee9e8b: #ea580c -> #c2410c)
    const start = await measure(page, '#fq-start-btn');
    checkContrast('A1', 'homepage quiz start button (dark theme)', start);

    // A2: next-question button after answering
    await page.click('#fq-start-btn');
    await page.waitForTimeout(150);
    const answerBtns = page.locator('.fq-answer');
    if (await answerBtns.count() > 0) {
      await answerBtns.first().click();
      await page.waitForTimeout(120);
    }
    const next = await measure(page, '#fq-next-btn');
    checkContrast('A2', 'homepage quiz next button (dark theme)', next);

    // A3: continue the walk to the result screen and measure the green send button
    const reached = await continueQuizWalk(page);
    if (reached) {
      const send = await measure(page, '#fq-send-btn');
      checkContrast('A3', 'homepage quiz send button (green, dark theme)', send);
    } else {
      record('A3', 'homepage quiz send button (green, dark theme)', false, { error: 'result screen not reached' });
    }

    // A5: scoreboard ember accents on dark (remaining #EA580C usage)
    const fig = await measure(page, '.pf-fig');
    checkContrast('A5', 'scoreboard figure label (#EA580C on dark)', fig);
    const link = await measure(page, '.pf-link');
    checkContrast('A6', 'scoreboard portfolio link (#EA580C on dark)', link);
    // focus-visible outline color declared for .pf-link
    const outline = await page.evaluate(() => {
      for (const sheet of document.styleSheets) {
        let rules; try { rules = sheet.cssRules; } catch { continue; }
        for (const r of rules) {
          if (r.selectorText && r.selectorText.includes('.pf-link:focus-visible')) {
            const m = r.style.outlineColor || r.style.outline || '';
            return m;
          }
        }
      }
      return null;
    });
    record('A7', 'scoreboard link focus-visible outline declared', outline !== null, { outlineColor: outline });
  } finally {
    consoleCheck('A-console', 'suite A (homepage dark)', pageErrors, resourceIssues);
    await context.close();
  }
}

// ---- Suite A2: light theme utility contrast (a35c58e) ----
async function suiteA2(browser) {
  const { context, page, pageErrors, resourceIssues } = await newPage(browser);
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(300);
    await page.click('[data-theme-toggle]');
    await page.waitForTimeout(250);
    const lightState = await page.evaluate(() => document.documentElement.classList.contains('light'));
    const orangeEls = await page.evaluate(() => Array.from(document.querySelectorAll('.text-orange-400')).length);
    const orange = orangeEls > 0 ? await measure(page, '.text-orange-400') : null;
    checkContrast('A4', 'light-theme orange-400 text on rendered background', orange);
    record('A4b', 'light theme actually applied after toggle', lightState === true, { orangeElementCount: orangeEls });
  } finally {
    consoleCheck('A2-console', 'suite A2 (light theme)', pageErrors, resourceIssues);
    await context.close();
  }
}

// ---- Suite B: application dialog behavior (desktop) ----
async function suiteB(browser) {
  const { context, page, pageErrors, resourceIssues } = await newPage(browser);
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    const trigger = page.locator('a[href="#apply"]').first();
    const triggerExists = await trigger.count() > 0;
    record('B0', 'apply trigger present', triggerExists);
    if (!triggerExists) return;

    // B1: open -> immediate focus on close button, card active
    await trigger.click();
    await page.waitForTimeout(120);
    let state = await page.evaluate(() => window.__qa.cardState());
    let active = await page.evaluate(() => window.__qa.activeDesc());
    record('B1', 'open: focus lands immediately on close button', active.inCard === true && /fs-close/.test(active.cls || ''), { active });
    record('B2', 'open: card semantics (role/aria-modal/label, not hidden)', state.role === 'dialog' && state.ariaModal === 'true' && !!state.ariaLabel && state.ariaHidden === null && state.inert === false, { state });
    record('B3', 'open: scrim aria-hidden stays true', state.scrimAriaHidden === 'true', { scrimAriaHidden: state.scrimAriaHidden });

    // B4: background isolation via inert
    const sample = await page.evaluate(() => window.__qa.backgroundInertSample());
    const allInert = sample.length > 0 && sample.every((s) => s.inert);
    record('B4', 'open: background body children inert (modal isolation)', allInert, { sampleCount: sample.length, nonInert: sample.filter((s) => !s.inert).map((s) => s.tag + '.' + s.cls) });

    // B5: focus trap - Tab from last wraps to first; Shift+Tab from first wraps to last
    const trap = await page.evaluate(() => {
      const f = window.__qa.focusablesInCard();
      if (f.length < 2) return { error: 'fewer than 2 focusables', count: f.length };
      f[f.length - 1].focus();
      return { first: f[0].className || f[0].tagName, last: f[f.length - 1].className || f[f.length - 1].tagName, count: f.length };
    });
    if (!trap.error) {
      await page.keyboard.press('Tab');
      await page.waitForTimeout(60);
      const afterTab = await page.evaluate(() => window.__qa.activeDesc());
      record('B5', 'focus trap: Tab from last focusable wraps into card', afterTab.inCard === true, { afterTab, focusableCount: trap.count });
      await page.evaluate(() => { const f = window.__qa.focusablesInCard(); f[0].focus(); });
      await page.keyboard.press('Shift+Tab');
      await page.waitForTimeout(60);
      const afterShift = await page.evaluate(() => window.__qa.activeDesc());
      record('B6', 'focus trap: Shift+Tab from first focusable wraps into card', afterShift.inCard === true, { afterShift });
    } else {
      record('B5', 'focus trap setup', false, trap);
      record('B6', 'focus trap shift-tab', false, trap);
    }

    // B7: Escape closes, restores focus to invoker, releases inert
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    state = await page.evaluate(() => window.__qa.cardState());
    active = await page.evaluate(() => window.__qa.activeDesc());
    const sampleAfter = await page.evaluate(() => window.__qa.backgroundInertSample());
    record('B7', 'Escape: dialog closed', state.open === false, { open: state.open });
    record('B8', 'Escape: focus restored to invoker (not in card)', active.inCard === false, { active });
    record('B9', 'Escape: card re-inerted and aria-hidden', state.inert === true && state.ariaHidden === 'true', { inert: state.inert, ariaHidden: state.ariaHidden });
    record('B10', 'Escape: background inert released', sampleAfter.every((s) => !s.inert), { nonReleased: sampleAfter.filter((s) => s.inert).length });

    // B11: closed card is not keyboard reachable
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const afterTabs = await page.evaluate(() => window.__qa.activeDesc());
    record('B11', 'closed card not tabbable (inert works)', afterTabs.inCard === false, { afterTabs });

    // B12: rapid open/close - no stale focus after the old 380ms timer window
    await trigger.click();
    await page.evaluate(() => document.querySelector('.fs-card .fs-close').click());
    await page.waitForTimeout(700);
    active = await page.evaluate(() => window.__qa.activeDesc());
    state = await page.evaluate(() => window.__qa.cardState());
    record('B12', 'rapid open/close: no stale focus inside card after 700ms', active.inCard === false && state.open === false && state.inert === true, { active, open: state.open });

    // B13: close button path + scrim path + reopen x3 consistency
    let consistent = true;
    const details = [];
    for (let i = 0; i < 3; i++) {
      await trigger.click();
      await page.waitForTimeout(120);
      const opened = await page.evaluate(() => window.__qa.cardState());
      const focused = await page.evaluate(() => window.__qa.activeDesc());
      if (i === 0) await page.click('.fs-card .fs-close');
      else if (i === 1) await page.evaluate(() => document.querySelector('.fs-scrim').click());
      else await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
      const closed = await page.evaluate(() => window.__qa.cardState());
      const restored = await page.evaluate(() => window.__qa.activeDesc());
      const ok = opened.open && focused.inCard && !closed.open && !restored.inCard && closed.inert;
      if (!ok) consistent = false;
      details.push({ cycle: i, closeVia: i === 0 ? 'close-button' : i === 1 ? 'scrim' : 'escape', ok });
    }
    record('B13', 'reopen x3: open/close consistency across all three exit paths', consistent, { details });
  } finally {
    consoleCheck('B-console', 'suite B (dialog)', pageErrors, resourceIssues);
    await context.close();
  }
}

// ---- Suite C: dialog on mobile viewport ----
async function suiteC(browser) {
  const { context, page, pageErrors, resourceIssues } = await newPage(browser, { viewport: { width: 375, height: 812 } });
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    const trigger = page.locator('a[href="#apply"]').first();
    await trigger.click();
    await page.waitForTimeout(150);
    const active = await page.evaluate(() => window.__qa.activeDesc());
    record('C1', 'mobile 375px: open focuses inside card', active.inCard === true, { active });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    const restored = await page.evaluate(() => window.__qa.activeDesc());
    record('C2', 'mobile 375px: Escape restores focus outside card', restored.inCard === false, { restored });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    record('C3', 'mobile 375px: no horizontal overflow with dialog closed', overflow === true);
  } finally {
    consoleCheck('C-console', 'suite C (mobile)', pageErrors, resourceIssues);
    await context.close();
  }
}

// ---- Suite D: reduced motion ----
async function suiteD(browser) {
  const { context, page, pageErrors, resourceIssues } = await newPage(browser, { reducedMotion: 'reduce' });
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    const reduced = await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    record('D0', 'prefers-reduced-motion honored by the page', reduced === true);
    const trigger = page.locator('a[href="#apply"]').first();
    await trigger.click();
    await page.waitForTimeout(120);
    const active = await page.evaluate(() => window.__qa.activeDesc());
    record('D1', 'reduced motion: open focuses immediately inside card', active.inCard === true, { active });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);
    const restored = await page.evaluate(() => window.__qa.activeDesc());
    record('D2', 'reduced motion: Escape restores focus', restored.inCard === false, { restored });
  } finally {
    consoleCheck('D-console', 'suite D (reduced motion)', pageErrors, resourceIssues);
    await context.close();
  }
}

// ---- Suite E: standalone quiz page (quiz.html) remaining audited pairs ----
async function suiteE(browser) {
  const { context, page, pageErrors, resourceIssues } = await newPage(browser);
  try {
    await page.goto(`${BASE}/quiz.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    checkContrast('E1', 'quiz.html start button (white on achiote)', await measure(page, '.start-btn'));
    checkContrast('E2', 'quiz.html kicker (achiote on paper)', await measure(page, '.kicker'));
    checkContrast('E3', 'quiz.html brand span (achiote on cream)', await measure(page, '.brand span'));
    checkContrast('E4', 'quiz.html send button (white on green)', await measure(page, '.send'));
    // walk quiz to reveal .next and .score
    const startBtn = page.locator('.start-btn');
    if (await startBtn.count() > 0 && await startBtn.isVisible().catch(() => false)) {
      await startBtn.click();
      await page.waitForTimeout(150);
    }
    for (let i = 0; i < 10; i++) {
      const nextVis = await page.evaluate(() => { const n = document.querySelector('.next'); return n && getComputedStyle(n).display !== 'none'; });
      if (nextVis) break;
      const ans = page.locator('button.answer:not([disabled])');
      if (await ans.count() === 0) break;
      await ans.first().click();
      await page.waitForTimeout(100);
      const nx = page.locator('.next:visible');
      if (await nx.count() > 0) { await nx.first().click(); await page.waitForTimeout(120); }
    }
    const nextVisible = await page.evaluate(() => { const n = document.querySelector('.next'); return n && getComputedStyle(n).display !== 'none'; });
    if (nextVisible) checkContrast('E5', 'quiz.html next button (white on achiote)', await measure(page, '.next'));
    else record('E5', 'quiz.html next button', false, { error: 'not revealed in 10 steps' });
    // score line appears on the result/score section - check after full walk
    const scoreVis = await page.evaluate(() => { const s = document.querySelector('.score'); return s && getComputedStyle(s).display !== 'none' && s.getBoundingClientRect().height > 0; });
    if (scoreVis) checkContrast('E6', 'quiz.html score line (achiote on paper)', await measure(page, '.score'));
    else {
      // measure even if hidden section: computed styles resolve when displayed; force-check via CSS var fallback
      const fallback = await page.evaluate(() => {
        const cs = getComputedStyle(document.documentElement);
        return { achiote: cs.getPropertyValue('--achiote').trim(), paper: cs.getPropertyValue('--paper').trim(), cream: cs.getPropertyValue('--cream').trim() };
      });
      const scorePair = evaluatePair('quiz.html score line (computed from CSS vars)', fallback.achiote || '#E4572E', fallback.paper || '#FFFDF7', { fontSizePx: 15, fontWeight: 700 });
      record('E6', 'quiz.html score line (achiote on paper, CSS-var fallback)', scorePair.pass, { note: 'element hidden at measure time; pair evaluated from declared tokens', ...scorePair });
    }
    checkContrast('E7', 'quiz.html display em (large text, achiote on cream)', await measure(page, '.brand-panel .big em'));
  } finally {
    consoleCheck('E-console', 'suite E (quiz page)', pageErrors, resourceIssues);
    await context.close();
  }
}

// ---- Suite F: light theme completion (MER-007 overrides) ----
async function suiteF(browser) {
  const { context, page, pageErrors, resourceIssues } = await newPage(browser);
  try {
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(300);
    await page.click('[data-theme-toggle]');
    await page.waitForTimeout(250);
    const isLight = await page.evaluate(() => document.documentElement.classList.contains('light'));
    record('F0', 'light theme active for suite F', isLight === true);

    // fq intro lede
    checkContrast('F1', 'light: quiz lede text', await measure(page, '.fq-lede'));
    // scoreboard panel (dark editorial surface in light theme)
    checkContrast('F2', 'light: scoreboard figure label on dark panel', await measure(page, '.pf-fig'));
    checkContrast('F3', 'light: scoreboard heading on dark panel', await measure(page, '.pf-h2'));
    checkContrast('F4', 'light: scoreboard body text on dark panel', await measure(page, '.pf-strap'));
    checkContrast('F5', 'light: scoreboard portfolio link on dark panel', await measure(page, '.pf-link'));
    checkContrast('F6', 'light: scoreboard caption text on dark panel', await measure(page, '.pf-line'));

    // quiz question screen
    await page.click('#fq-start-btn');
    await page.waitForTimeout(150);
    checkContrast('F7', 'light: quiz kicker', await measure(page, '#fq-kicker'));
    checkContrast('F8', 'light: quiz question heading', await measure(page, '#fq-text'));
    checkContrast('F9', 'light: quiz answer button (unselected)', await measure(page, '.fq-answer'));
    await page.locator('.fq-answer:not([disabled])').first().click();
    await page.waitForTimeout(120);
    checkContrast('F10', 'light: quiz insight text after answering', await measure(page, '#fq-insight'));
    checkContrast('F11', 'light: quiz next button', await measure(page, '#fq-next-btn'));
    checkContrast('F12', 'light: quiz selected answer button', await measure(page, '.fq-answer[style*="border"]'));

    // modal on light theme (self-contained dark card)
    await page.click('a[href="#apply"]');
    await page.waitForTimeout(150);
    checkContrast('F13', 'light: dialog title on dark card', await measure(page, '.fs-card-title'));
    checkContrast('F14', 'light: dialog sub text on dark card', await measure(page, '.fs-card-sub'));
    checkContrast('F15', 'light: dialog kicker on dark card', await measure(page, '.fs-card-kicker'));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);

    // theme-aware status tokens resolve in light theme
    const tokens = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return { ok: cs.getPropertyValue('--fq-status-ok').trim(), err: cs.getPropertyValue('--fq-status-err').trim() };
    });
    const okPair = evaluatePair('light: send-status ok token on white panel', tokens.ok || '#4ade80', '#ffffff', { fontSizePx: 14, fontWeight: 400 });
    const errPair = evaluatePair('light: send-status err token on white panel', tokens.err || '#f87171', '#ffffff', { fontSizePx: 14, fontWeight: 400 });
    record('F16', 'light: status tokens are AA-compliant (#15803d / #b91c1c)', okPair.pass && errPair.pass, { tokens, ok: okPair.ratio, err: errPair.ratio });
  } finally {
    consoleCheck('F-console', 'suite F (light theme)', pageErrors, resourceIssues);
    await context.close();
  }
}

async function main() {
  const runTs = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const outDir = path.join(scriptDir, 'evidence', runTs);
  fs.mkdirSync(outDir, { recursive: true });

  const { chromium } = await import(pathToFileURL(PW_ROOT).href);
  let browser;
  let engine = null;
  for (const candidate of [CANDIDATE_CHROMIUM, SYSTEM_CHROME]) {
    if (!fs.existsSync(candidate.replace(/\//g, path.sep))) continue;
    try {
      browser = await chromium.launch({ executablePath: candidate, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
      engine = candidate;
      break;
    } catch (err) {
      console.log(`launch failed with ${candidate}: ${String(err).split('\n')[0]}`);
    }
  }
  if (!browser) { console.error('No usable browser'); process.exit(2); }

  const server = await start(WORKTREE_PUBLIC, PORT);
  const env = {
    runTs,
    playwright: '1.66.1 (npx cache)',
    browserEngine: engine,
    browserVersion: browser.version(),
    node: process.version,
    target: WORKTREE_PUBLIC,
    branch: 'fix/mer-007-contrast-completion (working tree: 7829d0e + MER-007 completion fixes)',
    networkPolicy: 'all non-localhost requests aborted',
  };
  console.log('ENV ' + JSON.stringify(env));

  try {
    await suiteA(browser);
    await suiteA2(browser);
    await suiteB(browser);
    await suiteC(browser);
    await suiteD(browser);
    await suiteE(browser);
    await suiteF(browser);
  } finally {
    await browser.close();
    server.close();
  }

  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass).length;
  const summary = { env, total: results.length, passed, failed, results };
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(summary, null, 2));
  const log = results.map((r) => `${r.pass ? 'PASS' : 'FAIL'} [${r.id}] ${r.name}${Object.keys(r.details).length ? ' :: ' + JSON.stringify(r.details) : ''}`).join('\n');
  fs.writeFileSync(path.join(outDir, 'results.log'), `ENV ${JSON.stringify(env)}\n\n${log}\n\nSUMMARY ${passed}/${results.length} passed, ${failed} failed\n`);
  console.log(`\nSUMMARY ${passed}/${results.length} passed, ${failed} failed`);
  console.log(`evidence: ${outDir}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(2); });