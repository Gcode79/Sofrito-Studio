// ============================================================
// Sofrito Studio — external-link availability report
//
// REPORT ONLY — never a gate. Deterministic source checks (the
// homepage content contract, verify_all) decide pass/fail; this
// script only reports whether the external destinations the
// homepage links to are reachable right now. Availability is a
// property of the network and the remote sites, not of this
// source tree, so it is reported separately and always exits 0
// (exit 2 only when the report itself cannot be produced).
// ============================================================
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const links = [...new Set([...html.matchAll(/href="(https:\/\/[^"]+)"/g)].map(m => m[1]))]
  .filter(u => !u.startsWith('https://sofritostudio.com'));
if (!links.length) {
  console.error('verify-external-links: no external links found in public/index.html');
  process.exit(2);
}

console.log(`external-link availability — ${links.length} destinations (report only, not a gate)`);
let ok = 0;
for (const url of links) {
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'user-agent': 'sofrito-link-report/1.0' },
      signal: AbortSignal.timeout(15000),
    });
    console.log(`${res.ok ? 'OK  ' : 'FAIL'} ${res.status} ${url}`);
    if (res.ok) ok++;
  } catch (e) {
    console.log(`FAIL ERR ${url} — ${e.message}`);
  }
}
console.log(`reachable: ${ok}/${links.length}`);
process.exit(0);
