// Nested package adaptation of Mise 28fc7cb. Validate before npm can replace node_modules.
import { readFileSync, realpathSync, lstatSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const fail = (reason) => {
  console.error('[repo-context] Refusing operation:', reason);
  process.exit(1);
};
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const git = (...args) => execFileSync('git', args, {encoding:'utf8', stdio:['ignore','pipe','ignore']}).trim();
try {
  const cwd = realpathSync(process.cwd());
  const root = realpathSync(git('rev-parse','--show-toplevel'));
  const config = read(new URL('./repo-context.json', import.meta.url));
  if (!config.repository || !config.packageName || !config.packagePath ||
      cwd !== resolve(root,config.packagePath) ||
      cwd !== realpathSync(fileURLToPath(new URL('../',import.meta.url))) ||
      (process.env.INIT_CWD && realpathSync(process.env.INIT_CWD) !== cwd))
    fail('run from the intended worktree’s pivot-site directory');
  const origin = git('remote','get-url','origin').replace(/\.git\/?$/i,'').replace(/\/$/,'').toLowerCase();
  if (!['https://github.com/','git@github.com:','ssh://git@github.com/'].some(base => origin === base + config.repository.toLowerCase()))
    fail('unexpected Git origin');
  for (const file of ['node_modules','package.json','package-lock.json','wrangler.toml'])
    if (lstatSync(file,{throwIfNoEntry:false})?.isSymbolicLink()) fail('shared or redirected '+file);
  if (read('package.json').name !== config.packageName ||
      read('package-lock.json').packages[''].name !== config.packageName)
    fail('package or lock identity mismatch');
  const head = git('rev-parse','HEAD');
  if (process.env.GITHUB_ACTIONS === 'true' && head !== process.env.GITHUB_SHA) fail('CI candidate mismatch');
  console.log('[repo-context] OK', cwd, head);
} catch { fail('missing or unreadable Git, project or dependency metadata'); }
