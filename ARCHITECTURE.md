# Sofrito Studio Architecture

This document describes the technical architecture of the Sofrito Studio platform, a brand studio for food businesses built on Cloudflare Workers.

## Overview

Sofrito Studio is a static-first, Cloudflare edge platform that provides brand foundations for food businesses. The system combines a static frontend hosted on Cloudflare Workers with a D1 database, KV storage, Queues, and third-party integrations.

## Technology Stack

| Layer       | Tool                                        | Description |
|-------------|---------------------------------------------|-------------|
| Hosting     | Cloudflare Worker + `[assets]` serving `public/` | The application runs as a Cloudflare Worker, serving static assets from the public/ binding and handling API routes. |
| Database    | D1 (`DB`)                                   | SQLite-compatible database for storing leads, automation data, and business logic. |
| Config      | KV (`CONFIG`)                               | Key-value store for configuration, rate limits, and runtime overrides. |
| Async       | Queues `EMAIL_QUEUE` + `WEBHOOK_QUEUE`      | Cloudflare Queues for asynchronous processing of email sends and webhook handling. |
| Email       | Resend (Worker → Queue → consumer)          | Email sending via Resend, triggered by queue consumers. |
| Automation  | Zapier webhook (`WEBHOOK_URL`)              | Lead → Sheets/CRM handoff for lead.new, booking, invoice, and revenue events. |
| Payments    | Stripe (services + projects)                | Payment processing for services and projects. |
| Bookings    | Calendly                                    | Session bookings via signed webhook (`/api/calendly-webhook`). |
| Newsletter  | Buttondown                                  | Newsletter distribution and subscriber management. |
| AI          | OpenRouter (content, copy)                  | AI-powered content generation and copywriting via OpenRouter. |
| CI/CD       | GitHub Actions `ci.yml` (validation only)   | CI checks syntax, lint, schema freshness, and regression tests on push/PR. **It never deploys** — production releases are manual, via upload-compare-flip (`ops/sops/deploy.md`). |

## One-time Cloudflare Setup

The following manual steps are required to set up the Cloudflare resources:

1. **Create Resources**
   ```bash
   npx wrangler login
   npx wrangler d1 create sofrito-db          # paste database_id into wrangler.toml
   npx wrangler kv namespace create sofrito-config   # paste id into wrangler.toml
   npx wrangler queues create sofrito-emails
   npx wrangler queues create sofrito-webhooks
   ```

2. **Apply Schema and Seed Config**
   ```bash
   npx wrangler d1 migrations apply sofrito-db --remote
   bash scripts/seed-kv.sh
   ```

3. **Set Secrets**
   ```bash
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put WEBHOOK_URL
   npx wrangler secret put ADMIN_KEY
   npx wrangler secret put TIKTOK_EVENTS_TOKEN
   npx wrangler secret put STRIPE_API_KEY          # required for invoice sending
   npx wrangler secret put STRIPE_WEBHOOK_SECRET   # required for webhook verification
   npx wrangler secret put CALENDLY_WEBHOOK_SIGNING_KEY
   npx wrangler secret put BUTTONDOWN_API_KEY
   ```

4. **Deploy** — production releases use upload-compare-flip; see `ops/sops/deploy.md`. `npm run deploy` is not used for production releases.

## Local Development

```bash
cd pivot-site && npm run dev   # wrangler dev --local --persist
```

## Project Layout

```
public/            Static HTML hosted by Worker [assets] (Tailwind built to public/css/app.css via `npm run build:css`)
src/worker.js      Edge logic: handles /api/* routes, pretty URLs, queue consumers, hourly cron
src/lib/           Domain modules: billing, booking, automations, email, affiliates, http, outbox, pure
src/emails/        Email HTML templates imported as text by the Worker
schema.sql         GENERATED snapshot of migrations/ (see scripts/gen-schema-snapshot.mjs) — migrations/ is the source of truth
migrations/        Numbered D1 migration scripts (applied by `wrangler d1 migrations apply`)
scripts/           Test harnesses (test-runtime, test-queue, test-payments), KV seeding, content generators
tests/             Unit regression tests (`npm run test:unit`)
```

## System Behavior

- **Lead Handling**: Form submissions go to /api/contact and /api/lead → stored in D1 → trigger queues → Resend confirmation email + owner alert → WEBHOOK_QUEUE posts to the Zapier catch hook for CRM/Sheets.
- **Email Drip**: Automated follow-ups on days 2, 5, and 9 driven by the Worker's hourly cron (lead automations).
- **Payment Processing**: Stripe payment events (invoice.paid, checkout.session.completed, charge.refunded, disputes) are logged idempotently to the revenue table; receipts and booking links are delivered via the durable email outbox.
- **Reporting**: Weekly digest (Monday 17:00 UTC) is emailed to the business owner by the cron.
- **Bookings**: Calendly invitee.created/canceled webhooks upsert bookings, mirror leads, and drive session reminders + follow-ups.

## Deployment

**Manual only.** Production deploys use upload-compare-flip: (1) upload the new Worker version without routing traffic to it; (2) compare the uploaded bundle and bindings against the live version and the QA-graded candidate — any unexplained difference stops the deploy; (3) flip traffic to the new version in one deployment step; (4) verify live homepage, health endpoint, and counters; (5) rollback is flipping back to the prior version. `npm run deploy` is not used for production releases. CI validates code but never deploys. See the project's README.md for quick start instructions and ops/now.md for the current live worker version and deployment notes.
