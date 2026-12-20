# Sofrito independent local review

**Pass for the scoped preflight and payment checks** at 806bd053da84d888fb3a5eb69ff46382043e0113. Clean checkout before and after. Node 24.22.3 passed 9/9 preflight cases with simulated GitHub Actions SHA and all 24 payment assertions. See results.log. No install, external calls, deployment or hosted CI run.

Git objects match both e516e90 and e7e063f for src, migrations, schema.sql, wrangler.toml and runtime suite. Public assets match e7e063f exactly. Only the Mise portfolio sentence changes in public versus e516e90. Other differences involve preflight, CI, documentation and package lifecycle metadata. No dependency version changes. Both git diff --check comparisons passed.

CI uses Node 22 in pivot-site and runs synthetic cases before the wrapper validates Git origin, location, package and lock identity, selected symlinks and Actions SHA before spawning npm. The wrapper restricts commands to ci and run build:css. Direct npm ci can replace dependencies before preinstall. The CI workflow does not exercise the CSS build. Synthetic tests omit wrong-origin, symlink and lock mismatch fixtures.

The existing sof-context-install log identifies parent 6987e53 on both checks. Other context logs lack a recorded SHA and show lint/check without visible errors, queue and payments at 24 assertions each, 9 guard passes and 77 runtime passes. These logs cannot independently establish a complete rerun at the committed SHA.
