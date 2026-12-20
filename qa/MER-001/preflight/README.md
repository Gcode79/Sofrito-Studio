# MER-001 reconciliation and dependency preflight

Historical source e2c7b14d69a6c7d6bc9f152a98c8ce74d01874dc. OpenCode e516e9073e0c331a83638545e152826d06f01d05 incorporates the same runtime, schema and migration objects as e7e063fdd7b0a6238bf2cd2e87629f542cf38fec. Compare the independent object lists and local payment assertions in sof-grade/results.log. The portfolio line now describes the external scheduling boundary by omitting the misleading native booking claim. The guard validates the nested package before CI installs. Direct npm may delete a dependency tree before a lifecycle hook starts. Use node scripts/safe-npm.mjs ci from pivot-site.

Candidate 806bd053da84d888fb3a5eb69ff46382043e0113 on codex/sofrito-preflight. See files.txt and changes.diff. The worktree and ref inventories are an interim snapshot. No active checkout was reset. Offline install on the parent used the pending guard. After independent review a fresh pinned run from the clean final commit recorded its SHA before and after in sof-806.log. Run from pivot-site with locked dependencies.

    node scripts/verify-repo-context.mjs
    node --test scripts/test-repo-context.mjs
    npm run check
    npm run test:queue
    npm run test:payments
    npm run test:runtime

Check passed. 24 queue and 24 payment assertions passed. Runtime reported 77 passes, zero failures or skips. Independent scope was nine preflight tests and 24 payment assertions, plus code and tree inspection. Prior migration and browser results remain tied to their exact candidates in ../history-0028 and ../browser. No live Stripe, customer records, Turnstile, message delivery or deployed conversion path verified. Keep historical D1 review and delivery gates open.
