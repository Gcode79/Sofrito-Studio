import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const probe = (cwd, env = {}, args = []) => spawnSync(process.execPath, [
  resolve('scripts', args.length ? 'safe-npm.mjs' : 'verify-repo-context.mjs'), ...args
], { cwd, env:{...process.env,...env}, encoding:'utf8' });
test('legitimate worktree package', () => assert.equal(probe('.').status, 0));
for (const cwd of ['..','src','scripts']) {
  test('wrong context '+cwd, () => assert.equal(probe(cwd).status, 1));
}
test('different lifecycle origin', () => assert.equal(probe('.', {INIT_CWD:resolve('..')}).status, 1));
test('CI identity mismatch', () => assert.equal(probe('.', {GITHUB_ACTIONS:'true',GITHUB_SHA:'different'}).status, 1));
for (const args of [['run','build:css','--ignore-scripts=true'],['run','build:css','--prefix','..'],['exec','--help']]) {
  test('reject '+args.join(' '), () => assert.equal(probe('.',{},args).status,2));
}
