// Restrict the 28fc7cb wrapper to deterministic installs and the CSS build.
// No arbitrary npm arguments, prefix overrides, shell fragments or lifecycle suppression.
import './verify-repo-context.mjs';
import { spawnSync } from 'node:child_process';
const requested = JSON.stringify(process.argv.slice(2));
const args = [['ci'],['run','build:css']].find(command => JSON.stringify(command) === requested);
if (!args || Object.keys(process.env).some(k => /^npm_config_(global|workspace|workspaces|ignore_scripts)$/i.test(k))) {
  console.error('Use node scripts/safe-npm.mjs ci or run build:css without npm overrides');
  process.exit(2);
}
const result = spawnSync('npm', [...args,'--ignore-scripts=false','--global=false','--workspaces=false'],
  {env:Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== "npm_config_prefix")), stdio:'inherit', shell:process.platform === 'win32'});
process.exit(result.status ?? 1);
