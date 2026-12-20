# MER-114 · independent local browser evidence

Scoped PASS for Sofrito e7e063fdd7b0a6238bf2cd2e87629f542cf38fec. An isolated git archive used the locked dependencies, local Wrangler and disposable D1 with 27 migrations through 0028. Chromium 156.0.8078.79 at 375 × 800 loaded /quiz?test=1 and answered five questions. Keyboard submission invoked the actual contact Worker. After the 201 committed, Playwright dropped that response. The inline recovery state retained the entered name. Retrying returned 200 and displayed “Test request recorded.” One test lead persisted. Independent local inspection confirmed five answer markers and the 10-of-10 score. One quiz_started, quiz_completed and quiz_lead_accepted event each. No outbox jobs.

From a disposable checkout at that SHA with installed locked dependencies and Python Playwright, copy fixture.js, qa.toml and local.sh from the evidence folder into pivot-site. Copy browser.py to its parent. Start with a fresh localdb. From pivot-site run

    bash local.sh d1 migrations apply local-db
    bash local.sh dev --ip 127.0.0.1 --port 8799

From its parent run python browser.py. The database filename glob reflects the synthetic DB ID and installed Wrangler version. Check the sole lead's message locally for five arrows and score. run.log contains only sanitized outcomes.

Turnstile widget and server verification were simulated. The browser blocked non-local traffic and the local fixture rejected other Worker fetches. No provider, CRM, real email, delivery, production or commercial effectiveness conclusion. Local dev emitted CSP report requests, which returned 204. No production calls or deployment.
