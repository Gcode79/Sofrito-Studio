# MER-001 and MER-008 successor

Review Gcode79/Sofrito-Studio commit c6f7a82efc1988c8a3addc77f0e3033abd7d1ea5 against 82f065e. No earlier patches need applying. See sof-final-qa.md for final component rulings. Preserve initial holds as history.

In a fresh full-history clone at the successor, use Node 24.22.3 and only synthetic local bindings. From the root with no post-scheduler folder

    git archive 7ff9dedae7b0bda58eaee8ab7ffbf1b5828bf5f3 post-scheduler/src post-scheduler/package.json post-scheduler/migrations | tar -x
    cd pivot-site
    npm ci --ignore-scripts --no-audit --no-fund
    npm run check
    npm run test:queue
    npm run test:payments
    npm run test:runtime

The 46 tests include the reconciliation journey. To reproduce the separate historical upgrade failure in a disposable copy, append upgrade-test.mjs to scripts/test-runtime.js and run node --test --test-name-pattern=extended scripts/test-runtime.js. The failed historical case is a release gate. preflight.sql was fixture-tested against the main schema. Require a verified provider reconciliation before cutover. Do not treat an empty local fixture as production evidence. No deploy or approval is implied.
