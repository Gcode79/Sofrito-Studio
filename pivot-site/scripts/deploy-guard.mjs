// `npm run deploy` is deliberately disabled. Production releases follow the
// upload-compare-flip procedure in ops/sops/deploy.md. A bare `wrangler deploy`
// routes traffic in one step with no compare, and can pick the wrong config.
console.error([
  'npm run deploy is disabled for Sofrito production.',
  'Release with the upload-compare-flip procedure in ops/sops/deploy.md:',
  '  1. upload the new Worker version without routing traffic to it',
  '  2. compare the uploaded bundle and bindings with the live version and the QA-graded candidate',
  '  3. flip traffic to the new version in one deployment step',
  '  4. verify the live homepage, health endpoint, and counters',
  '  5. rollback is flipping back to the prior version',
  'Always pass --config wrangler.toml to every wrangler command.',
].join('\n'));
process.exit(1);
