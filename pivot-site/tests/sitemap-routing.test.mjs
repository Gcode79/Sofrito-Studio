// Sitemap ↔ routing coverage test — catches the class of 404 where a page is
// added to public/sitemap.xml without a matching pretty URL (PRETTY_URLS in
// src/worker.js) or file on disk, and vice versa: a PRETTY_URLS entry whose
// target file was renamed/removed. Pure file reads; no worker import, no loader.
//
// Run: node --test tests/sitemap-routing.test.mjs

import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const workerSrc = readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8');
const publicDir = fileURLToPath(new URL('../public/', import.meta.url));

// Parse PRETTY_URLS entries from the worker source (map literal, flat entries).
function parsePrettyUrls(src) {
  const map = new Map();
  const start = src.indexOf('const PRETTY_URLS = {');
  assert.ok(start !== -1, 'PRETTY_URLS found in worker.js');
  const end = src.indexOf('};', start);
  const body = src.slice(start, end);
  for (const m of body.matchAll(/'([^']+)':\s*'([^']+)'/g)) {
    map.set(m[1], m[2]);
  }
  assert.ok(map.size > 0, 'PRETTY_URLS entries parsed');
  return map;
}

const prettyUrls = parsePrettyUrls(workerSrc);
const sitemap = readFileSync(new URL('../public/sitemap.xml', import.meta.url), 'utf8');
const locs = [...sitemap.matchAll(/<loc>(https:\/\/sofritostudio\.com[^<]*)<\/loc>/g)].map((m) => m[1]);

function fileExistsForPath(path) {
  if (path === '' || path === '/') return existsSync(publicDir + 'index.html');
  if (path.endsWith('.html')) return existsSync(publicDir + path);
  return existsSync(publicDir + path.replace(/^\//, '') + '.html');
}

test('every sitemap URL resolves via PRETTY_URLS or a real file in public/', () => {
  const missing = [];
  for (const loc of locs) {
    const path = new URL(loc).pathname;
    const routable = prettyUrls.has(path) || fileExistsForPath(path);
    if (!routable) missing.push(loc);
  }
  assert.deepEqual(missing, [], `sitemap URLs with no route/file: ${missing.join(', ')}`);
});

test('every PRETTY_URLS target exists as a file in public/', () => {
  const missing = [];
  for (const [route, target] of prettyUrls) {
    if (!target.startsWith('/')) missing.push(`${route} -> ${target} (non-asset target)`);
    else if (!existsSync(publicDir + target.replace(/^\//, ''))) missing.push(`${route} -> ${target}`);
  }
  assert.deepEqual(missing, [], `PRETTY_URLS entries pointing at missing files: ${missing.join(', ')}`);
});

test('no .html URL is listed in the sitemap (pretty-URL canonical policy)', () => {
  const withHtml = locs.filter((loc) => new URL(loc).pathname.endsWith('.html'));
  assert.deepEqual(withHtml, [], 'sitemap should list canonical pretty URLs only');
});
