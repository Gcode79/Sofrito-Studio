# MER-001 • Engineering evidence only

Private review material. Never merge this branch. Base 82f065e02f0deb4741c2dacda3395a7023b17949. Drive v3 zip SHA-256 d0d1f9a05e4616276f00919077c07278a9be46bf96d42281288c016e56c6220e. The 0024 candidate is sof-v3.patch alone. Run from a disposable full-history checkout, Node 24.22.3, no production bindings.

    (cd qa/MER-001 && sha256sum -c SHA256SUMS)
    git apply qa/MER-001/sof-v3.patch
    cd pivot-site
    npm ci --ignore-scripts --no-audit --no-fund
    npm run check
    npm run test:queue
    npm run test:payments
    npm run test:runtime

Original logs record check success, 24 queue and 24 payment assertions, 37 runtime passes and two scheduler skips. To reproduce the supplemental check in that disposable checkout with no existing post-scheduler directory, from pivot-site

    git -C .. archive 7ff9dedae7b0bda58eaee8ab7ffbf1b5828bf5f3 post-scheduler/src post-scheduler/package.json post-scheduler/migrations | tar -x -C ..
    node --test --test-name-pattern='^scheduler ' scripts/test-runtime.js

scheduler.log records both passes against historical tree 8fa3f2ce71e69b7809d68a7a97af16b051885e8c. Its current studio-PC equivalence is unproven. Do not deploy the scheduler. QA must independently check migrations 0021–0024, payment reconciliation, credit, refunds, disputes, limiter, outbox and delivery. MER-008 requires the isolated full $997 journey.

MER-003 claims.patch is a separate working draft on main. It applies cleanly over v3. Reconcile PRs 29–32 with their owners before integrating. It changes turnaround copy, including the follow-up email, while preserving the 48-hour reschedule rule. No live changes.

## MER-008 local reconciliation supplement

After applying v3 in the disposable checkout and installing dependencies as above, from its root, append the supplemental test once to reuse the runtime fixtures.

    cat qa/MER-001/journey.mjs >> pivot-site/scripts/test-runtime.js
    cd pivot-site
    node --test --test-name-pattern='^MER-008' scripts/test-runtime.js

journey.log records one passing integrated simulation. Live-mode event flags are synthetic data inside an in-memory test with mocked network calls. A quiz lead is created, operator linkage and project approval are simulated, then the signed session and invoice event handlers, invoice trigger, credit resolver and migrated monthly revenue view run together. Session $400 plus $597 final invoice yields $997. A $100 refund leaves $897 net and $300 retained session credit. Each event is delivered twice. Counts remain two original transactions and one refund. This does not exercise the actual application decision, approval, Stripe provider, mail delivery, final fulfillment or production.
