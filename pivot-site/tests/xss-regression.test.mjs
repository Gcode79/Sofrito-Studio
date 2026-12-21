// Regression test for XSS fix in setStatus (site.js).
//
// Verifies that setStatus uses textContent (not innerHTML) when rendering
// status messages, so attacker-controlled strings cannot execute as HTML.
//
// Run from the pivot-site directory:
//   node tests/xss-regression.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// ---------------------------------------------------------------- mock DOM
class MockElement {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.className = '';
    this.innerHTMLSet = null;
    this.disabled = false;
    this.value = '';
    this.children = [];
    this.listeners = {};
    this.attributes = {};
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  getAttribute(name) {
    return this.attributes[name];
  }
  set innerHTML(value) {
    this.innerHTMLSet = value;
  }
  get innerHTML() {
    return this.innerHTMLSet;
  }
  addEventListener(type, fn) {
    (this.listeners[type] || (this.listeners[type] = [])).push(fn);
  }
  removeEventListener() {}
  appendChild(child) {
    this.children.push(child);
    if (typeof child.textContent === 'string') {
      this.textContent += child.textContent;
    }
  }
  querySelector() { return new MockElement('child'); }
  querySelectorAll() { return []; }
  classList = { add() {}, remove() {}, contains() { return false; } };
  style = {};
  click() {}
  focus() {}
  blur() {}
  get elements() { return {}; }
}

const elements = new Map();
function getElementById(id) {
  if (!elements.has(id)) elements.set(id, new MockElement(id));
  return elements.get(id);
}

// localStorage stub
const localStorageStore = new Map();
const localStorage = {
  getItem(k) { return localStorageStore.get(k) || null; },
  setItem(k, v) { localStorageStore.set(k, String(v)); },
};

// fetch stub — returns a resolved JSON response
async function fetchStub() {
  return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
}

const document = {
  getElementById,
  documentElement: { lang: 'en' },
  addEventListener() {},
  removeEventListener() {},
};
const window = {
  location: { hostname: 'sofritostudio.com', protocol: 'https:', pathname: '/', search: '', href: 'https://sofritostudio.com/' },
  localStorage,
  fetch: fetchStub,
  IntersectionObserver: undefined,
  navigator: { language: 'en' },
  addEventListener() {},
  removeEventListener() {},
  crypto: { subtle: { digest() { return Promise.resolve(new ArrayBuffer(0)); } } },
  TextEncoder: class {
    encode(s) { return new Uint8Array([...s].map(c => c.charCodeAt(0))); }
  },
};
window.SITE = {};
window.I18N = {};
document.body = { appendChild() {}, classList: { add() {}, remove() {}, contains() { return false; } } };
document.createElement = () => new MockElement('created');
document.querySelectorAll = () => [];
document.querySelector = () => new MockElement('child');

window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
// ---------------------------------------------------------------- load site.js
const siteSource = await readFile(join(process.cwd(), 'public', 'js', 'site.js'), 'utf-8');

// Evaluate site.js in a sandbox with mock DOM, capturing window.__test_setStatus
const wrapped = new Function(
  'window', 'document', 'fetch', 'console', 'localStorage', 'IntersectionObserver', 'location', 'navigator',
  siteSource + '\nreturn window.__test_setStatus;'
);
const setStatus = wrapped(window, document, fetchStub, console, localStorage, class { observe() {} unobserve() {} disconnect() {} }, window.location, window.navigator);

// ---------------------------------------------------------------- tests
test('setStatus uses textContent, not innerHTML, for safe text', () => {
  const el = getElementById('guide-status');
  setStatus('guide-status', "It's on the way. Check your inbox.", true);
  assert.strictEqual(el.textContent, "It's on the way. Check your inbox.");
  assert.strictEqual(el.innerHTMLSet, null, 'innerHTML must not be assigned');
  assert.ok(el.className.includes('text-green-600'));
});

test('setStatus does not execute injected HTML (XSS payload)', () => {
  const el = getElementById('guide-status');
  const payload = '<img src=x onerror=alert(1)>';
  setStatus('guide-status', payload, false);
  assert.strictEqual(el.textContent, payload, 'textContent must contain raw payload');
  assert.strictEqual(el.innerHTMLSet, null, 'innerHTML must not be assigned — XSS sink neutralized');
  assert.ok(el.className.includes('text-red-600'));
});

test('setStatus renders payload literally as text (no HTML execution)', () => {
  const el = getElementById('contact-status');
  const payload = '<a href="javascript:alert(1)">click me</a>';
  setStatus('contact-status', payload, false);
  assert.strictEqual(el.textContent, payload);
  assert.strictEqual(el.innerHTMLSet, null);
});

test('setStatus handles missing element gracefully', () => {
  assert.doesNotThrow(() => setStatus('nonexistent-id', 'some text', true));
});
