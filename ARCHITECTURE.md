# Sofrito Studio — Architecture and Deployment Runbook

This is the single authoritative document for how this repository is built,
checked, and deployed. It was reconciled against the actual code and the
actual release process on 2026-11-09 (audit remediation). Where any other
document disagrees with this one — including earlier revisions of this file,
which described a `deploy.yml` auto-deploy pipeline and a Make.com-driven
system that do not exist — this document governs.

**There is no automatic deployment.** No push, merge, or CI run moves
production. Deployment is a manual, gated procedure (see the runbook
below), and CI is validation only.

## System map

| Part | Where | What it is |
|---|---|---|
| Application | `pivot-site/` | One Cloudflare Worker (`sofrito-studio`) serving the static site and all `/api/*` logic |
| Worker entry | `pivot-site/src/worker.js` | Fetch router, queue consumers, and the scheduled (cron) handler |
| Libraries | `pivot-site/src/lib/` | `http.js` (shared helpers, Turnstile, substitution), `email.js` (template registry, queue send/consume, TikTok events), `billing.js` (Stripe), `booking.js` (Calendly), `automations.js` (scheduled follow-ups, sweeps, digest), `affiliates.js` (Sofrito Partners), `outbox.js` (durable email outbox), `pure.js` |
| Email templates | `pivot-site/src/emails/*.html` | Bundled into the Worker as text modules and registered in `REPO_EMAIL_TEMPLATES` (`src/lib/email.js`). A KV value at `templates/emails/<name>` overrides the bundled body at send time; with KV empty the bundled template is what sends |
| Static site | `pivot-site/public/` | Served through the `ASSETS` binding with `run_worker_first = true` and `html_handling = "none"` (see `pivot-site/wrangler.toml`; changing one requires the other) |
| Database | D1 binding `DB` | Leads, email tracking (`emails_sent`, `email_log`), Stripe payments, projects, invoices, events, newsletter subscribers. Schema evolves through numbered files in `pivot-site/migrations/` — append-only, never edit a recorded migration |
| Config store | KV binding `CONFIG` | `site/config`, `packages/*`, `scoring/weights`, template overrides, rate-limit counters, A/B test state |
| Queues | `EMAIL_QUEUE`, `WEBHOOK_QUEUE` | Email sends and outbound webhooks are queue-backed; consumers live in the same Worker |
| Schedule | Cron `0 * * * *` (hourly) | Drives the automations in `src/lib/automations.js` (follow-ups, nudges, safety-net sweeps, weekly digest) |
| Second site | `ii-site/` | The Impossible Interiors static pages tracked in this repo. Separate property with its own serving path; the deployment runbook below covers `pivot-site` only |
| Repo checks | `scripts/verify_all.py` | Source verification harness over the active roots (`pivot-site`, `ii-site`); `scripts/test_verify_all.py` is its contract test |

## Request and message flow

- **Forms** (`/api/lead`, `/api/founding-application`, `/api/partners/signup`)
  verify a Cloudflare Turnstile token (fail-closed, hostname-pinned),
  validate strictly, and rate-limit per IP through a KV counter
  (10/minute; the counter is exact for serial traffic and approximate
  under concurrency — acceptable for a limiter; nothing that must be
  strict is counted in KV).
- **Founding spots** are counted in D1 by `GET /api/founding-status`: a
  spot is taken only when an application has converted (marked `won`, a
  payment recorded for it, or a paid checkout lead with the same email).
- **Email**: handlers enqueue through `enqueueEmail`; the consumer
  resolves the body as KV override → bundled registry → a body composed
  in code (`job.html`, used by the pipeline digest), substitutes values
  with HTML escaping by default, and sends via Resend with a stable
  per-job `Idempotency-Key`. Payment emails additionally pass through
  the durable outbox (`src/lib/outbox.js`).
- **Webhooks**: Stripe and Calendly webhooks are signature-verified
  before any state changes. Outbound `lead.new` webhooks go through
  `WEBHOOK_QUEUE` (Zapier → Sheets); a missing `WEBHOOK_URL` without
  `WEBHOOK_DISABLED=true` is a loud failure, never a silent drop.
- **Admin** routes require `Authorization: Bearer <ADMIN_KEY>`.

## Local development and checks

```bash
cd pivot-site
npm ci
npm run check        # lint + syntax (lint runs inside check; there is no separate lint step)
npm run test:queue
npm run test:payments
npm run test:runtime
npm run test:email
npm run test:founding
npm run verify:founding-status
npm run verify:phone-contract
npm run verify:homepage
npm run verify:css   # public/css/app.css must equal a fresh Tailwind build
cd ..
python3 scripts/verify_all.py        # repo-level harness
python3 scripts/test_verify_all.py   # harness contract tests
```

CI (`.github/workflows/ci.yml`) runs exactly this set on pushes to `main`
and on pull requests, plus a separate report-only job for external-link
availability that never gates. `public/css/app.css` is a committed build
artifact of `build-input.css` (`npm run build:css`); rebuild and commit it
whenever the input or the scanned pages change.

## Deployment runbook (manual, gated)

Deployment uses the Cloudflare Worker Versions API in an
upload-compare-flip sequence. Do not substitute `wrangler deploy` for a
production release: it skips the comparison step that makes the flip
safe.

1. **Candidate.** Identify the exact commit to release. Work from a
   verified checkout of that commit — never from a local mirror that
   may have drifted.
2. **Checks.** The full check set above must be green at that commit,
   and the candidate must carry its required review and a recorded
   owner approval naming the exact commit. A green CI run is evidence,
   not approval.
3. **Prime the rollback.** Read the live deployment and record the
   current production version ID and deployment ID. That version is
   the rollback target; confirm it before uploading anything.
4. **Build inputs.** The Worker bundle is built from `pivot-site/src/`
   (module format, `nodejs_compat`, text rules for `src/emails/*.html`
   and `public/blog/*.html`); the assets payload is `pivot-site/public/`
   including its `_headers` and `_redirects`, which the upload turns
   into the assets configuration.
5. **Upload without deploying.** Create a new Worker version from the
   bundle and assets, keeping the live bindings (names, types, and
   secret values carry over by reference — secret values are never read
   or re-entered). Production traffic still runs the old version.
6. **Compare.** Read the new version back and compare it against the
   live version: bindings identical by name and type, handlers
   identical, compatibility identical, assets configuration identical,
   and the script/assets differing only where the candidate intends.
   Any unexplained difference stops the release.
7. **Flip.** Create a deployment sending 100% of traffic to the new
   version. Record the deployment ID.
8. **Post-release checks.** Fetch the changed surfaces live and compare
   them to the committed files (status and content); exercise the
   changed behavior; spot-check unchanged surfaces. Availability
   evidence (a 200, a byte match) is not proof of production behavior —
   verify behavior where the release changes it.
9. **Rollback.** If any post-release check fails, create a deployment
   back to the version recorded in step 3 immediately, then investigate
   from the rolled-back state. A behavioral failure after a flip
   reverts first and explains second.

Migrations, when a release carries them, are applied to D1 as their own
separately-gated step (`wrangler d1 migrations apply` from
`pivot-site/`), ordered with the release by the change's own plan —
never assumed, never bundled silently into the flip.

## Configuration and secrets

Runtime configuration lives in `pivot-site/wrangler.toml` (bindings,
cron, compatibility) and in KV (`site/config`, `packages/*`). Secrets
are Worker secrets, set once through the Cloudflare dashboard or
`wrangler secret put`, and are never stored in this repository:
`RESEND_API_KEY`, `STRIPE_API_KEY`, `STRIPE_WEBHOOK_SECRET`,
`CALENDLY_WEBHOOK_SIGNING_KEY`, `TURNSTILE_SECRET_KEY`, `ADMIN_KEY`,
`TIKTOK_EVENTS_TOKEN`, `BUTTONDOWN_API_KEY`, and the plain-text
bindings listed in the live version's binding set (notification
addresses, site URL, webhook target). `TIKTOK_TEST_EVENT_CODE` is
optional and staging-only: when set, TikTok events are routed to the
test queue; production leaves it unset.

## What this document deliberately does not describe

- No CI/CD deployment pipeline exists; do not build one against this
  document — changing the deployment model is an owner decision.
- `ops/sops/deploy.md` documents the older PC-side `wrangler deploy`
  path (and a rollback to a legacy site that is no longer tracked in
  this repo). For production releases it is superseded by the runbook
  above; its two-config warning still applies to anyone running
  Wrangler by hand on the PC.
- Historical layouts (`deploy/`, `cloudflare/src`, root-level `public/`)
  and Make.com scenario flows referenced by older documents are gone;
  the automations they named run in the Worker's scheduled handler.
