# Sofrito Studio — branding and websites for independent food businesses

This repository is the working home of **Sofrito Studio** ([sofritostudio.com](https://sofritostudio.com)): brand identity and website design for independent food businesses — restaurants, food trucks, caterers, and pop-ups. It holds the live website and its Worker, the Impossible Interiors sub-site, and the studio's own business material (outreach, strategy, research, client templates).

> **Scope, stated plainly:** `pivot-site/` is the production application — one Cloudflare Worker serving the marketing site, the lead/founding-application intake, Stripe checkout and webhooks, invoicing, and a queue-driven email system. The rest of the repo is the business around it, not more application. The site's published offer is a fixed-scope design sprint ($997); a founding cohort (10 spots, tracked publicly at `/api/founding-status`) ran ahead of the general offer.

## Repository layout (as it actually is)

| Path | What it is |
| --- | --- |
| `pivot-site/` | The production app: Worker source (`src/`), static site (`public/`), D1 migrations, tests and verification scripts (`scripts/`). |
| `ii-site/` | Impossible Interiors — a standalone static sub-site (virtual staging), deployed separately to `ii.sofritostudio.com`. |
| `scripts/` | Repo-level tooling: `verify_all.py` (the verification harness, also the pre-commit gate), HTML/SEO validators, and the pivot-guard scripts. (The content generators live in `pivot-site/scripts/`.) |
| `growth/`, `sales/`, `strategy/`, `research/` | Business material — outreach, offers, planning, market research. Not application code. |
| `client-templates/` | Templates for client deliverables. |
| `ops/` | Operating procedures and the decision log. Note: `ops/sops/deploy.md` describes an older PC-side deploy path; the deployment section below governs. |
| `config/` | Configuration templates (`.env.example`). |
| `ARCHITECTURE.md` | Architecture and runbook notes. Where it disagrees with this README or the code, the code wins. |

## Architecture

```text
Browser ──> Cloudflare Worker "sofrito-studio" (sofritostudio.com, www)
              ├─ Static assets (public/) via the ASSETS binding
              ├─ D1 "sofrito-db" — leads, invoices, applications
              ├─ KV "CONFIG" — site configuration + email template overrides
              ├─ Queue "sofrito-emails" ──> consumed by the same Worker (Resend)
              ├─ Queue "sofrito-webhooks" ──> consumed by the same Worker
              ├─ Stripe — Checkout sessions + signature-verified webhooks
              └─ Cron (hourly) — automations: digests, follow-ups, cleanups
ii-site/ ──> separate static deployment at ii.sofritostudio.com
```

### Main modules (`pivot-site/src/`)

- **`worker.js`** — the fetch/queue/scheduled entry point: routes `/api/*` (lead intake, founding applications, contact, newsletter, events, partners, admin), Stripe and Calendly webhooks, the CSP report endpoint, queue consumers, and the hourly cron.
- **`lib/http.js`** — request/response helpers: JSON parsing with body-size caps, field validation and escaping-by-default template substitution, Turnstile verification (fail-closed, hostname-pinned), the admin Bearer check.
- **`lib/email.js`** — the email system: a bundled template registry (`src/emails/`, 32 templates) with per-template KV override from `CONFIG`, queue-based sending through Resend, and conversion-event reporting.
- **`lib/billing.js`** — Stripe checkout/session and invoice logic.
- **`lib/booking.js`** — booking and scheduling integration.
- **`lib/automations.js`** — the cron-driven automations (pipeline digest, follow-ups).
- **`lib/pure.js`, `lib/outbox.js`** — shared pure helpers and the durable outbox.

## Requirements

- Node.js 22 (CI) and npm; Python 3 for `scripts/verify_all.py`.
- A Cloudflare account with the Worker, D1 database, KV namespace, and queues from `pivot-site/wrangler.toml`.
- Stripe account (checkout + webhook endpoint), Resend account (email sending), Cloudflare Turnstile site (form protection).
- No runtime npm dependencies — the Worker is plain JavaScript; dev dependencies are Tailwind, ESLint, Sharp (image tooling), and Wrangler.

## Local development

```bash
cd pivot-site
npm ci
npm run build:css   # regenerate public/css/app.css from build-input.css
npm run dev         # wrangler dev --local --persist
npm run check       # lint + syntax checks across src/ and scripts/
npm run test:queue && npm run test:payments && npm run test:runtime
```

The committed `public/css/app.css` is a build artifact of `build:css` — regenerate it whenever utility classes change; do not hand-edit it.

## Environment and secrets

Names only — values live in the Worker's secret store / CI, never in the repo. `pivot-site/.env.example` lists the full set for local tooling.

| Variable | Purpose |
| --- | --- |
| `STRIPE_SECRET_KEY` | Server-side Stripe API (checkout, invoices). |
| `STRIPE_WEBHOOK_SECRET` | Verifies Stripe webhook signatures. |
| `RESEND_API_KEY` | Email sending from the queue consumer. |
| `ADMIN_KEY` | Bearer credential for the `/api/admin/*` and lead-management routes. |
| `TURNSTILE_SECRET_KEY` | Server-side Turnstile verification for the intake forms. |

## Data and migrations

D1 (`sofrito-db`) holds leads, founding applications, invoices, partners, and events. Migrations are numbered, append-only SQL in `pivot-site/migrations/` (`0001`–`0019`) and are applied as their own deliberate step — code deploys do not run migrations implicitly. KV `CONFIG` holds site configuration and optional per-template email overrides; a `scripts/seed-kv.sh` seeding path exists for template seeding. Queues `sofrito-emails` and `sofrito-webhooks` each have a dead-letter queue; consumers run inside the same Worker.

## Payments and email

- **Lead flow:** `/api/lead` validates the submission (phone number required, 7+ digits), verifies Turnstile, and creates a Stripe Checkout session; the pricing/fee terms on the page are the published offer.
- **Founding applications:** `/api/founding-application` validates strictly, rate-limits per IP via KV, stores a deterministic lead id, and queues two emails — the owner notification and the applicant acknowledgement. `/api/founding-status` reports spots taken from a D1 count.
- **Webhooks:** Stripe (and Calendly) webhooks are signature-verified and processed through `sofrito-webhooks`.
- **Email:** sends are queued (`sofrito-emails`) and delivered by the consumer via Resend. Template resolution is KV override → bundled registry → a plain subject-line fallback.

## Testing and CI

- `npm run check` (ESLint + `node --check` over the source and scripts), `npm run test:queue`, `npm run test:payments`, `npm run test:runtime` — the regression suites, run in CI on every push/PR (`.github/workflows/ci.yml`). CI currently runs the lint step both inside `check` and standalone.
- `scripts/verify_all.py` — the repo verification harness (syntax, JSON, HTML, assets, workflow and Worker-import checks). It is also the pre-commit gate (`.githooks/pre-commit`; enable with `git config core.hooksPath .githooks`).
- Standalone verification scripts in `pivot-site/scripts/`: `verify-founding-status.mjs` (founding-spots logic), `verify-phone-contract.mjs` (phone validation contract), `smoke-test-apis.js` (`npm run smoke:api`).
- `.github/workflows/uptime.yml` — health-checks `/` and `/api/health` every 6 hours.

## Deployment — how it actually works

Deployment is **manual**; nothing in CI deploys this site.

1. Verify the candidate: the check/test set above is green and the exact commit is recorded.
2. Apply any D1 migrations as their own gated step.
3. Build inputs: `npm run build:css` if styles changed.
4. Deploy from `pivot-site/` with `npm run deploy` (`wrangler deploy --config wrangler.toml`) — in the fleet's upload-compare-flip discipline: compare the candidate against live before the flip, and keep the previous Worker version identified for rollback (Wrangler retains prior versions).
5. Post-release: confirm `https://sofritostudio.com/` and `/api/health` answer 200 (the uptime workflow checks both every 6 hours) and walk the lead and founding forms.

`ii-site/` deploys separately as a static site to `ii.sofritostudio.com`.

## Security and operational notes

- Form endpoints that create checkout sessions or applications verify Turnstile server-side (fail-closed, hostname-pinned) and rate-limit by IP in KV. `/api/contact` relies on validation plus a per-email KV flag — it renders no Turnstile widget.
- Admin and lead-management routes require the `ADMIN_KEY` Bearer credential. Stripe/Calendly webhooks are fulfilled only from signature-verified events.
- The `_headers` file sets the security-header baseline (frame denial, `nosniff`, referrer/permissions policies, COOP, and a report-only CSP reporting to `/csp-report`) for asset responses.
- **Known issues at this head** (found by the 2026-11-09 source audit; repair is in draft PR #39): two founding-cohort email templates (`founding-application-ack.html`, `founding-application-notify.html`) are missing from the bundled registry and fall back to a plain subject line when no KV override is set; and `scripts/verify_all.py` still scans retired directory roots, so its green result under-covers the current application — rely on the CI suites above until the repair merges.
- Nothing in this repo deploys itself: no auto-deploy workflow exists, by design.

## Further reading

- Architecture/runbook notes: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- Worker configuration: [`pivot-site/wrangler.toml`](pivot-site/wrangler.toml)
- Verification harness: [`scripts/verify_all.py`](scripts/verify_all.py)
- Operating procedures and decisions: [`ops/`](ops/)
