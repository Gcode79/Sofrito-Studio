// ============================================================
// Sofrito Studio — turnaround-wording regression check
// Run: node scripts/check-turnaround-wording.js [publicDir]
// Wired into `npm run check`. No dependencies.
//
// Guards the owner-ruled canonical turnaround formulation
// "within two business days of written direction approval"
// (MER-101 ruling, 2026-12-23; claims register S3 "48 hours"
// SUPERSEDED, S4 "The 60-second audit" governs turnaround copy).
//
// FAILS (exit 1) when, anywhere under public/:
//   1. the superseded phrase "written direction lock" appears; or
//   2. "48 hours" appears as anything other than an enumerated
//      allowance below — a bare "48 hours" launch/turnaround
//      promise is a defect, never a keep.
//
// ALLOWANCES (exhaustive; each cites its governing source):
//   A. "48 hours' notice" — the session-reschedule notice.
//      Claims register K2 keep (censused in the 2026-12-18
//      claims sweep; partners/index/terms instances are the
//      reschedule notice, a different commitment from the
//      turnaround promise).
//   B. The /terms governing equation, verbatim:
//      "within 48 hours — two business days — after the
//      direction is set" — /terms is the contractual source
//      for the turnaround formulation (owner ruling
//      2026-12-14); the equation equates 48 hours with two
//      business days and is not a bare calendar-hours promise.
//
// "Direction lock" as the /terms defined process term (the
// definition at terms.html and "after direction lock" process
// uses) is NOT this check's target: the check binds the exact
// superseded turnaround phrase and bare 48-hours promises.
// ============================================================
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = process.argv[2] ? resolve(process.argv[2]) : join(here, '..', 'public');
// Default also scans customer-facing email templates (receipts, notices). The
// superseded phrase must not reach an email. src/lib is NOT scanned: it holds
// SQL windows such as '-48 hours' that are not turnaround copy.
const scanRoots = process.argv[2] ? [publicDir] : [publicDir, join(here, '..', 'src', 'emails')];

const TEXT_EXTS = new Set(['.html', '.js', '.json', '.txt', '.xml', '.css', '.svg', '.md']);
const SUPERSEDED = 'written direction lock';
const ALLOWANCES = [
  { name: "K2 keep: reschedule notice (\"48 hours' notice\")", re: /48 hours['\u2019] notice/g },
  { name: '/terms equation: "within 48 hours — two business days — after the direction is set"', re: /within 48 hours \u2014 two business days \u2014 after the direction is set/g },
];

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (TEXT_EXTS.has(extname(p).toLowerCase())) yield p;
  }
}

const violations = [];
let filesScanned = 0;
let allowancesApplied = 0;

for (const file of scanRoots.flatMap((root) => [...walk(root)])) {
  filesScanned += 1;
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    const where = `${file}:${i + 1}`;
    if (line.includes(SUPERSEDED)) {
      violations.push(`${where}: superseded phrase "${SUPERSEDED}" — canonical is "written direction approval"`);
    }
    // Mask allowance spans, then any remaining "48 hours" is a defect.
    let masked = line;
    for (const a of ALLOWANCES) {
      const hits = masked.match(a.re);
      if (hits) {
        allowancesApplied += hits.length;
        masked = masked.replace(a.re, ' '.repeat(9));
      }
    }
    let idx = masked.indexOf('48 hours');
    while (idx !== -1) {
      violations.push(`${where}: bare "48 hours" turnaround claim (not an enumerated allowance)`);
      idx = masked.indexOf('48 hours', idx + 1);
    }
  });
}

if (violations.length > 0) {
  console.error(`turnaround-wording check: FAIL — ${violations.length} violation(s)`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log(`turnaround-wording check: PASS — ${filesScanned} files scanned under ${scanRoots.join(', ')}, 0 violations, ${allowancesApplied} allowance instance(s) applied`);
