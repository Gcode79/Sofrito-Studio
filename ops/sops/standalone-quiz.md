# Standalone Front-Door Check

The Worker serves `/quiz` and `/quiz.html`. The result form posts the score and all five answers to `POST /api/contact`. Each page instance creates one random retry token. D1 enforces one lead ID for that token. A repeat with the same details returns the existing receipt. Changing a previously accepted payload with the same token returns 409. A fresh page creates a fresh request, subject to the existing email cooldown.

Only a committed row can produce a creation or replay receipt. The page keeps the answers until the visitor leaves and locks the button after acceptance. The normal contact confirmation and CRM webhook are queued on first creation. A receipt confirms intake. Delivery still depends on the existing queues and downstream operators.

## Verification and independent QA

From the repository root, use the locked dependencies and a disposable local D1 store. Run the browser against the loopback URL printed by Wrangler.

```sh
cd pivot-site
node scripts/safe-npm.mjs ci
npm run check
npm run test:queue
npm run test:payments
npm run test:runtime
npx wrangler deploy --dry-run --config wrangler.toml --outdir /tmp/sofrito-quiz-bundle
npx wrangler d1 migrations apply sofrito-db --local --persist-to /tmp/sofrito-quiz-qa --config wrangler.toml
npx wrangler dev --local --persist-to /tmp/sofrito-quiz-qa --config wrangler.toml
```

- Open `/quiz?test=1` on a phone-sized viewport. Answer all five questions. Check the score, keyboard submission, blank or invalid inputs, and readable inline status.
- Submit synthetic details. Confirm one local row with the intended answers and score. Use the local store command below for the aggregate. Test records carry status `test` and source `front-door-check-standalone-test` and skip confirmation and CRM dispatch.
- Repeat with a failed database write and with a lost response after persistence. The automated runtime tests cover both. Verify retained inputs, a single stored lead and a single accepted event on retry. A rate-limited second request or malformed success response must leave the form retryable.
- Check `window.__sofritoEvents` in test mode. Expect `quiz_started`, `quiz_completed` and `quiz_lead_accepted` with empty event data. Confirm no requests to the production collector. Check the ordinary contact form and homepage quiz still accept their original payload.
- Record the tested SHA, browser, viewport, local results and QA reviewer. For authorized release verification, separately record evidence of real provider delivery through the approved process.

```sh
npx wrangler d1 execute sofrito-db --local --persist-to /tmp/sofrito-quiz-qa --config wrangler.toml --command "SELECT source, status, count(*) AS leads FROM leads WHERE source LIKE 'front-door-check-standalone%' GROUP BY source, status"
```

## Measurement

Use D1 rows with source exactly `front-door-check-standalone` for accepted live-form intake. Report the explicitly marked test source separately. The page recognizes `?test=1` and the existing `sofrito_test` local-storage flag. Use synthetic addresses and local bindings for QA. Unmarked synthetic traffic, automated traffic and unqualified enquiries can still look like ordinary submissions. A sale requires separate payment evidence.

Umami measures starts, completions and acknowledged submissions. Events carry no names, email addresses, scores, answers, lead IDs or retry tokens. A visitor can block the tracker or leave before receiving a receipt. Aggregate browser counts and persisted intake can therefore differ.

## Release and rollback

The release unit is the Worker and its static assets together. This patch uses the existing schema. Record the current Worker version, independent acceptance evidence and owner authorization before the normal release from `pivot-site/` using `npm run deploy` as described in [the deployment procedure](deploy.md).

Before release, a reviewed revert of the quiz commit on a new branch removes the change. If a released version needs rollback, the authorized operator can restore the recorded previous Worker version with its matching assets using the Cloudflare version history, then check the public quiz and contact paths. Keep D1 records for reconciliation. The previous version restores the standalone mail-app dependency and loses the pretty route.

## Outstanding technical debt and transfer

| Item | Evidence or dependency | Exit condition |
|---|---|---|
| Independent verification and release | Local synthetic evidence only at patch preparation | Independent reviewer records acceptance and authorized operator verifies the released version |
| Confirmation and audit delivery | The intake receipt precedes external email and CRM delivery | Approved QA records provider delivery and downstream fulfillment evidence separately |
| Digital Fix | Existing Astro source and offer specification are pending transfer | Reconcile the supplied source and terms against main before implementing or releasing |
| Repository handback | The full engineering handover and its Section 9 are pending transfer | Reconcile remaining scope, record the authorized release evidence and obtain explicit owner acceptance |
