# Sofrito Studio — Pivot Site (Brand Studio)

Job: 1 · MCP: cloudflare-builds · Last updated: 2026-09-09

Brand foundations for food businesses. Static-first, Cloudflare edge, zero-cost
automation stack. Recipe blog → brand studio.

## Stack (never deviate)

| Layer       | Tool                                        |
|-------------|---------------------------------------------|
| Hosting     | Cloudflare Worker + `[assets]` serving `public/` |
| Database    | D1 (`DB`)                                   |
| Config      | KV (`CONFIG`)                              |
| Async       | Queues `EMAIL_QUEUE` + `WEBHOOK_QUEUE`     |
| Email       | Resend (Worker → Queue → consumer)         |
| Automation  | Make.com (webhook-triggered scenarios)     |
| Payments    | Stripe (services + projects) |
| Newsletter  | Buttondown                                 |
| AI          | OpenRouter (content, copy)                 |
| CI/CD       | GitHub Actions `ci.yml` — validation only. **Releases are manual**, via upload-compare-flip (`ops/sops/deploy.md`); a push to main never moves production. |

## One-time Cloudflare setup (the only manual work)

```bash
npx wrangler login

# 1. Resources
npx wrangler d1 create sofrito-db          # paste database_id into wrangler.toml
npx wrangler kv namespace create sofrito-config   # paste id into wrangler.toml
npx wrangler queues create sofrito-emails
npx wrangler queues create sofrito-webhooks

# 2. Schema + config
npx wrangler d1 migrations apply sofrito-db --remote
bash scripts/seed-kv.sh

# 3. Secrets (also mirrored as GitHub Secrets for CI)
# Authoritative list = .env.example. Local-only vars (e.g. OPENROUTER_API_KEY for
# scripts/) go in a local .env, NOT as worker secrets.
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put WEBHOOK_URL             # Make.com scenario endpoint (was MAKE_WEBHOOK_URL)
npx wrangler secret put ADMIN_KEY
npx wrangler secret put TIKTOK_EVENTS_TOKEN
npx wrangler secret put STRIPE_API_KEY          # required for invoice sending
npx wrangler secret put STRIPE_WEBHOOK_SECRET   # required for webhook verification
npx wrangler secret put CALENDLY_WEBHOOK_SIGNING_KEY
npx wrangler secret put BUTTONDOWN_API_KEY

# 4. Deploy + go live
npx wrangler deploy                     # FIRST-TIME SETUP ONLY (workers.dev). Production releases: ops/sops/deploy.md
# in wrangler.toml set pattern = "sofritostudio.com" and point DNS (CNAME)
# when the pivot is ready to cut over from the retail site.
```

## Local dev

```bash
npx wrangler dev --local
```

## Layout

```
public/            static HTML (Tailwind built to public/css/app.css via `npm run build:css`)
src/worker.js      edge logic: /api/* + queue consumers + hourly cron
src/lib/           domain modules: billing, booking, automations, email, affiliates, http, outbox, pure
src/emails/        email HTML templates imported as text by the Worker
schema.sql         GENERATED snapshot of migrations/ (scripts/gen-schema-snapshot.mjs) — migrations/ is the source of truth
migrations/        numbered D1 migrations
scripts/           seed-kv.sh, test harnesses, content generators
tests/             unit regression tests (npm run test:unit)
automations/make/  Make.com blueprint JSONs + README (legacy reference)
```

## Live system behavior

- Lead form → `/api/contact` / `/api/lead` → D1 → queues → Resend confirm + owner alert
  + `WEBHOOK_QUEUE` → Zapier catch hook (`WEBHOOK_URL`, Sheets/CRM) + drip start.
- Drip: Day 2 / 5 / 9 driven by the Worker's hourly cron lead automations.
- Any Stripe payment (invoice.paid / checkout.session.completed / charge.refunded / disputes) → `revenue` log (idempotent) → owner alert.
- Weekly digest emailed to owner (cron, Monday 17:00 UTC).
- Calendly bookings drive session reminders and follow-ups (hourly cron).

See `automations/make/README.md` for the legacy scenario catalog.
## Reliability changes: local validation and rollout

Use Node 22.13+ (CI uses Node 22), then `npm ci`. Run `npm run check`,
`npm run test:queue`, `npm run test:payments`, and `npm run test:runtime`.
The runtime suite applies all D1 migrations to in-memory SQLite and exercises
signed webhook handlers, invoice retries, email recovery, and scheduler claims
with synthetic providers. `npm run check` includes undefined-variable linting.

Before deploying this revision, apply migration `0018_payment_delivery.sql` to
the intended database through the approved deployment process. It adds payment
identities, a processed-payment ledger, and a durable receipt/booking outbox.
Code intentionally fails payment processing if its required schema is missing,
allowing Stripe to retry after the migration is applied. Remote migration and
deployment require founder approval.

New payments record the Stripe PaymentIntent associated with the latest paid
purchase. Historical rows are not matched by email on refunds. Reconcile legacy
refunds against Stripe and backfill payment identities only after verifying the
specific purchase. Unmatched refunds emit a reconciliation error instead of
changing unrelated lead records.

Payment emails are persisted before acknowledging Stripe. Immediate dispatch
and the hourly outbox sweep enqueue pending work using stable delivery IDs.
Queue retries reuse the provider idempotency key; successful delivery records
suppress later redeliveries. Monitor pending outbox rows and the email dead-letter
queue. Outbox recovery covers publication to the queue; exhausted provider
retries still require dead-letter reconciliation. Provider idempotency retention
is finite, so reconcile ambiguous sends before replaying very old messages.

Invoice retries persist the remote invoice ID, inspect its state and marked
line items, and use a separate idempotency key for each Stripe write. Existing
unmarked draft invoices and uncertain legacy attempts require reconciliation
before retrying them. The social scheduler has separate provisioning and approval
requirements documented in `post-scheduler/OPERATIONS.md`.