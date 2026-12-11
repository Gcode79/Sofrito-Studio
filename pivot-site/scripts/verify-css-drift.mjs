// ============================================================
// Sofrito Studio — CSS build-and-drift check
//
// public/css/app.css is a committed build artifact of
// build-input.css (npm run build:css, Tailwind 3). This check
// rebuilds the CSS to a temporary file and fails if the
// committed artifact differs by even one byte — a drifted
// artifact means the shipped styles no longer match the source.
//
// Run after `npm ci` (the Tailwind CLI comes from devDependencies).
// Exit 0 = no drift. Exit 1 = drift. Exit 2 = check cannot run.
// ============================================================
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = fileURLToPath(new URL('..', import.meta.url));
const bin = join(appDir, 'node_modules', '.bin', process.platform === 'win32' ? 'tailwindcss.cmd' : 'tailwindcss');
if (!existsSync(bin)) {
  console.error('verify-css-drift: tailwindcss CLI not found — run `npm ci` first');
  process.exit(2);
}

const tmp = mkdtempSync(join(tmpdir(), 'sofrito-css-'));
const outFile = join(tmp, 'app.css');
try {
  const r = spawnSync(bin, ['-i', 'build-input.css', '-o', outFile, '--minify'], {
    cwd: appDir, encoding: 'utf8', timeout: 180000,
  });
  if (r.status !== 0) {
    console.error('verify-css-drift: tailwind build failed');
    console.error((r.stderr || '').slice(0, 1000));
    process.exit(2);
  }
  const built = readFileSync(outFile);
  const committed = readFileSync(join(appDir, 'public', 'css', 'app.css'));
  if (built.equals(committed)) {
    console.log(`CSS OK: public/css/app.css matches a fresh build (${committed.length} bytes)`);
    process.exit(0);
  }
  let at = 0;
  while (at < Math.min(built.length, committed.length) && built[at] === committed[at]) at++;
  console.error(`CSS DRIFT: committed ${committed.length} bytes vs fresh build ${built.length} bytes; first difference at byte ${at}`);
  console.error('Rebuild with `npm run build:css` and commit the result, or revert the source change.');
  process.exit(1);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
