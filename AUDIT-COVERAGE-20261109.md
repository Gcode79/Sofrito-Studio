# Sofrito-Studio — Audit Coverage Manifest (2026-11-09)

Scope: every file tracked at the pinned base `bd8e265b573ac9a1929b15d8d3c5dba1a5b19c79`
(270 files), classified by the deepest examination each file actually received
in the 2026-11-09 source-review remediation. A file appears exactly once, in its
highest class. "Covered" never means more than the class definition says.

Files created by the remediation itself (all authored and test-covered in the
change that adds them): `pivot-site/scripts/test-email.js`,
`pivot-site/scripts/test-founding.js`, `pivot-site/scripts/verify-homepage-contract.mjs`,
`pivot-site/scripts/verify-css-drift.mjs`, `pivot-site/scripts/verify-external-links.mjs`,
`scripts/test_verify_all.py`, and this manifest.

## Class definitions

- **A — Individually examined.** Read and, where applicable, rendered, traced, or
  rebuilt during this remediation; the basis is named per file.
- **B — Exercised by the standing automated suites.** Imported or executed by the
  repo test suites (`test:runtime`, `test:queue`, `test:payments`, `test:email`,
  `test:founding`), the template-registry enumeration, `npm run check` (lint +
  syntax), or the harness module-load checks. Not line-reviewed in this pass.
- **C — Harness-scanned only.** Covered by the repaired `verify_all.py` checks
  (syntax, well-formedness, asset resolution, workflow references, JSON validity,
  hygiene warnings). No behavioral test.
- **D — Non-executable material.** Research, sales, strategy, operations, and
  client-template content. Inventoried and classified here, deliberately NOT
  code-audited; listing them is not a judgment of their content.
- **E — Binary assets.** Images and fonts. Integrity established by git blob
  SHA-1 at checkout only; no content audit is possible or claimed.

## Class A — individually examined (21 files)

| File | Basis |
|---|---|
| `.github/workflows/ci.yml` | rewired (step 3); YAML parsed |
| `ARCHITECTURE.md` | rewritten as the authoritative runbook (step 5) |
| `pivot-site/build-input.css` | CSS build source for the drift check |
| `pivot-site/package.json` | scripts wired (step 3) |
| `pivot-site/public/_headers` | security-header evidence (step 4) |
| `pivot-site/public/css/app.css` | drift analyzed rule-by-rule; rebuilt from source (step 3) |
| `pivot-site/public/index.html` | homepage content contract (step 3) |
| `pivot-site/scripts/verify-founding-status.mjs` | pre-existing; run + wired into CI (step 3) |
| `pivot-site/scripts/verify-phone-contract.mjs` | extended with the /api/lead phone cases; wired into CI |
| `pivot-site/src/emails/founding-application-ack.html` | render-tested with KV empty |
| `pivot-site/src/emails/founding-application-notify.html` | render-tested with KV empty; escaping tested |
| `pivot-site/src/lib/affiliates.js` | Turnstile + rate-limit trace |
| `pivot-site/src/lib/automations.js` | pipeline-digest call site + A/B KV state read |
| `pivot-site/src/lib/billing.js` | checkout-session + price paths read (phone/stripe contract) |
| `pivot-site/src/lib/email.js` | finding 1 fix + TikTok test_event_code fix; read in full |
| `pivot-site/src/lib/http.js` | substitute/escape + Turnstile implementation read |
| `pivot-site/src/worker.js` | route/protection trace in full; founding notes fix (step 4) |
| `pivot-site/tailwind.config.cjs` | content-scan paths verified during drift analysis |
| `pivot-site/wrangler.toml` | bindings/cron/assets config read for the runbook |
| `scripts/verify_all.py` | finding 2; repaired (step 2b) |
| `.githooks/pre-commit` | read in full; the local gate that runs the harness |

## Class B — exercised by the standing automated suites (65 files)

- `pivot-site/migrations/0001_initial.sql` (5015 B)
- `pivot-site/migrations/0002_lead_qualifiers.sql` (472 B)
- `pivot-site/migrations/0003_invoice_triggers.sql` (2384 B)
- `pivot-site/migrations/0004_calendly_bookings.sql` (1092 B)
- `pivot-site/migrations/0005_fix_money_views.sql` (950 B)
- `pivot-site/migrations/0006_growth_engine.sql` (11062 B)
- `pivot-site/migrations/0007_hosting_addon.sql` (587 B)
- `pivot-site/migrations/0008_leads_alignment.sql` (1066 B)
- `pivot-site/migrations/0009_checkout_lifecycle.sql` (1119 B)
- `pivot-site/migrations/0010_checkout_url.sql` (242 B)
- `pivot-site/migrations/0011_email_log_tracking.sql` (733 B)
- `pivot-site/migrations/0012_booking_reschedule_urls.sql` (120 B)
- `pivot-site/migrations/0013_invoice_milestone_check.sql` (2109 B)
- `pivot-site/migrations/0014_email_dedup_index.sql` (271 B)
- `pivot-site/migrations/0015_leads_submit_key.sql` (1116 B)
- `pivot-site/migrations/0016_leads_paid_amount.sql` (941 B)
- `pivot-site/migrations/0017_affiliate_program.sql` (3207 B)
- `pivot-site/migrations/0018_payment_delivery.sql` (957 B)
- `pivot-site/migrations/0019_invoice_protocol_version.sql` (488 B)
- `pivot-site/public/js/feeling.js` (11232 B)
- `pivot-site/public/js/site.js` (18750 B)
- `pivot-site/public/js/theme.js` (1549 B)
- `pivot-site/scripts/ai-lib.js` (7301 B)
- `pivot-site/scripts/generate-blog-post.js` (4810 B)
- `pivot-site/scripts/generate-case-study.js` (1431 B)
- `pivot-site/scripts/generate-newsletter.js` (2205 B)
- `pivot-site/scripts/generate-social-batch.js` (3224 B)
- `pivot-site/scripts/html-loader.mjs` (692 B)
- `pivot-site/scripts/smoke-test-apis.js` (1912 B)
- `pivot-site/scripts/test-payments.js` (6656 B)
- `pivot-site/scripts/test-queue.js` (4686 B)
- `pivot-site/scripts/test-runtime.js` (23205 B)
- `pivot-site/src/emails/abandoned-nudge-2.html` (1746 B)
- `pivot-site/src/emails/abandoned-nudge.html` (1636 B)
- `pivot-site/src/emails/booking-cancel-notify.html` (1951 B)
- `pivot-site/src/emails/booking-link.html` (2244 B)
- `pivot-site/src/emails/booking-notify.html` (2399 B)
- `pivot-site/src/emails/booking-nudge.html` (1634 B)
- `pivot-site/src/emails/dispute-notify.html` (1932 B)
- `pivot-site/src/emails/follow-up-day1.html` (2678 B)
- `pivot-site/src/emails/follow-up-day30.html` (1912 B)
- `pivot-site/src/emails/follow-up-lead-reminder.html` (1808 B)
- `pivot-site/src/emails/form-confirm.html` (1506 B)
- `pivot-site/src/emails/invoice-paid-notify.html` (1606 B)
- `pivot-site/src/emails/invoice-trigger-notify.html` (2309 B)
- `pivot-site/src/emails/lead-won.html` (1747 B)
- `pivot-site/src/emails/lead_acknowledgement.html` (1273 B)
- `pivot-site/src/emails/new-lead-notify.html` (2129 B)
- `pivot-site/src/emails/onboarding-pack.html` (1573 B)
- `pivot-site/src/emails/payment-failed-notify.html` (1640 B)
- `pivot-site/src/emails/payment-nudge.html` (1546 B)
- `pivot-site/src/emails/price-override-notify.html` (1247 B)
- `pivot-site/src/emails/receipt.html` (2742 B)
- `pivot-site/src/emails/referral-invite.html` (1814 B)
- `pivot-site/src/emails/refund-notify.html` (1607 B)
- `pivot-site/src/emails/revenue-notify.html` (1968 B)
- `pivot-site/src/emails/session-reminder.html` (2089 B)
- `pivot-site/src/emails/unbilled-final-notify.html` (2109 B)
- `pivot-site/src/emails/unbooked-session-notify.html` (1835 B)
- `pivot-site/src/emails/welcome-1.html` (1816 B)
- `pivot-site/src/emails/welcome-2.html` (2202 B)
- `pivot-site/src/emails/welcome-3.html` (2154 B)
- `pivot-site/src/lib/booking.js` (18684 B)
- `pivot-site/src/lib/outbox.js` (1550 B)
- `pivot-site/src/lib/pure.js` (3083 B)

## Class C — harness-scanned only (49 files)

- `.github/workflows/uptime.yml` (1109 B)
- `.gitignore` (1196 B)
- `config/.env.example` (1618 B) — environment template; inventoried, not executed or scanned
- `ii-site/assets/fonts/LICENSE-great-vibes.txt` (431 B)
- `ii-site/assets/style.css` (11294 B)
- `ii-site/index.html` (32674 B)
- `ii-site/robots.txt` (164 B) — platform-consumed configuration; inventoried, not harness-scanned
- `ii-site/sitemap.xml` (528 B)
- `ii-site/virtual-staging-cost/index.html` (8548 B)
- `ii-site/virtual-staging-disclosure-guide/index.html` (11485 B)
- `pivot-site/.env.example` (2579 B) — environment template; inventoried, not executed or scanned
- `pivot-site/.gitignore` (702 B)
- `pivot-site/KILO_DEPLOY_AFFILIATE.md` (4251 B)
- `pivot-site/README.md` (5652 B)
- `pivot-site/automations/make/README.md` (4615 B)
- `pivot-site/automations/make/prompts/first-reply.md` (993 B)
- `pivot-site/automations/make/prompts/promo-seasonal.md` (775 B)
- `pivot-site/automations/make/scenarios/s1-new-lead-to-sheets.json` (1333 B)
- `pivot-site/eslint.config.mjs` (1416 B)
- `pivot-site/package-lock.json` (139727 B)
- `pivot-site/public/_redirects` (23 B) — platform-consumed configuration (parsed into the assets config at upload); inventoried, not harness-scanned
- `pivot-site/public/alternatives.html` (23241 B)
- `pivot-site/public/cancelled.html` (2843 B)
- `pivot-site/public/cottage-food-brand-identity.html` (17606 B)
- `pivot-site/public/css/feeling.css` (5589 B)
- `pivot-site/public/css/theme.css` (3685 B)
- `pivot-site/public/demos/cocina-de-fuego.html` (10594 B)
- `pivot-site/public/demos/mamas-sofrito.html` (9663 B)
- `pivot-site/public/demos/smoke-and-steel.html` (10018 B)
- `pivot-site/public/favicon.svg` (16119 B)
- `pivot-site/public/food-truck-branding.html` (18771 B)
- `pivot-site/public/partners.html` (20405 B)
- `pivot-site/public/pos-locked-websites.html` (17910 B)
- `pivot-site/public/privacy.html` (5641 B)
- `pivot-site/public/quiz.html` (12189 B)
- `pivot-site/public/robots.txt` (71 B) — platform-consumed configuration; inventoried, not harness-scanned
- `pivot-site/public/sitemap.xml` (1407 B)
- `pivot-site/public/specialty-food-websites.html` (19077 B)
- `pivot-site/public/success.html` (7507 B)
- `pivot-site/public/terms.html` (7075 B)
- `pivot-site/qa-matrix.md` (1578 B)
- `pivot-site/schema.sql` (10598 B)
- `pivot-site/scripts/post-template.html` (3860 B)
- `pivot-site/scripts/seed-kv.sh` (2738 B)
- `scripts/brand_kit_convert.py` (3182 B)
- `scripts/pivot-guard.ps1` (4574 B)
- `scripts/pivot-guard.sh` (3393 B)
- `scripts/validate_html_nesting.py` (1202 B)
- `scripts/validate_seo_batch.py` (2749 B)

## Class D — non-executable material (classified, not audited) (84 files)

- `README.md` (3643 B)
- `client-templates/client-site-artisan.html` (11716 B)
- `client-templates/client-site-basic.html` (13066 B)
- `client-templates/client-templates-library.md` (215 B)
- `client-templates/project-agreement.md` (2608 B)
- `client-templates/project-proposal.md` (2141 B)
- `client-templates/project-recap-email.html` (2781 B)
- `config/config-templates.md` (158 B)
- `content-guidelines.md` (9436 B)
- `growth/content-calendar.md` (3835 B)
- `growth/growth-marketing.md` (192 B)
- `growth/social/SOCIAL-VISUAL-STANDARD.md` (51499 B)
- `growth/social/approval-workflow.md` (3972 B)
- `growth/social/approved/CTA-2026-09-11-B01/alt-text.md` (1996 B)
- `growth/social/approved/CTA-2026-09-11-B01/approval.md` (4096 B)
- `growth/social/approved/CTA-2026-09-11-B01/caption.txt` (3534 B)
- `growth/social/approved/SS-2026-09-09-SP01/alt-text.md` (2624 B)
- `growth/social/approved/SS-2026-09-09-SP01/approval.md` (7444 B)
- `growth/social/approved/SS-2026-09-09-SP01/caption.txt` (1634 B)
- `growth/social/approved/SS-2026-09-09-SP01/delivery-package.md` (9303 B)
- `growth/social/approved/SS-2026-09-09-SP01/export-spec.md` (14521 B)
- `growth/social/approved/SS-2026-09-09-SP01/original-source.md` (5509 B)
- `growth/social/approved/SS-2026-09-09-SP01/slides/sp01-slide-01.html` (5915 B)
- `growth/social/approved/SS-2026-09-09-SP01/slides/sp01-slide-02.html` (3244 B)
- `growth/social/approved/SS-2026-09-09-SP01/slides/sp01-slide-03.html` (2622 B)
- `growth/social/approved/SS-2026-09-09-SP01/slides/sp01-slide-04.html` (2605 B)
- `growth/social/approved/SS-2026-09-09-SP01/slides/sp01-slide-05.html` (2595 B)
- `growth/social/approved/SS-2026-09-09-SP01/slides/sp01-slide-06.html` (3133 B)
- `growth/social/approved/SS-2026-09-09-SP01/slides/sp01-slide-07.html` (3153 B)
- `growth/social/approved/SS-2026-09-09-SP02/alt-text.md` (2700 B)
- `growth/social/approved/SS-2026-09-09-SP02/approval.md` (3767 B)
- `growth/social/approved/SS-2026-09-09-SP02/caption.txt` (1614 B)
- `growth/social/approved/SS-2026-09-09-SP02/slides/sp02-slide-01.html` (2501 B)
- `growth/social/approved/SS-2026-09-09-SP02/slides/sp02-slide-02.html` (2610 B)
- `growth/social/approved/SS-2026-09-09-SP02/slides/sp02-slide-03.html` (2606 B)
- `growth/social/approved/SS-2026-09-09-SP02/slides/sp02-slide-04.html` (2592 B)
- `growth/social/approved/SS-2026-09-09-SP02/slides/sp02-slide-05.html` (2559 B)
- `growth/social/approved/SS-2026-09-09-SP02/slides/sp02-slide-06.html` (3098 B)
- `growth/social/approved/SS-2026-09-09-SP03/alt-text.md` (2564 B)
- `growth/social/approved/SS-2026-09-09-SP03/approval.md` (2936 B)
- `growth/social/approved/SS-2026-09-09-SP03/caption.txt` (2931 B)
- `growth/social/approved/SS-2026-09-09-SP03/slides/sp03-slide-01.html` (2611 B)
- `growth/social/approved/SS-2026-09-09-SP03/slides/sp03-slide-02.html` (2621 B)
- `growth/social/approved/SS-2026-09-09-SP03/slides/sp03-slide-03.html` (2621 B)
- `growth/social/approved/SS-2026-09-09-SP03/slides/sp03-slide-04.html` (2615 B)
- `growth/social/approved/SS-2026-09-09-SP03/slides/sp03-slide-05.html` (2617 B)
- `growth/social/approved/SS-2026-09-09-SP03/slides/sp03-slide-06.html` (3137 B)
- `growth/social/approved/SS-2026-09-09-SP03/slides/sp03-slide-07.html` (3134 B)
- `growth/social/asset-register.md` (7337 B)
- `growth/social/carousels/SS-2026-09-09-SP01/brief.md` (4235 B)
- `growth/social/carousels/SS-2026-09-09-SP01/copy.md` (4330 B)
- `growth/social/carousels/SS-2026-09-09-SP01/sample-evaluation.md` (7330 B)
- `growth/social/carousels/SS-2026-09-09-SP02/brief.md` (3798 B)
- `growth/social/carousels/SS-2026-09-09-SP02/copy.md` (4369 B)
- `growth/social/carousels/SS-2026-09-09-SP03/brief.md` (4424 B)
- `growth/social/content-calendar.md` (3991 B)
- `growth/social/content-library.md` (6022 B)
- `growth/social/content-strategy.md` (8493 B)
- `growth/social/design-system/carousel-tokens.yml` (1606 B)
- `growth/social/drafts/SP-01-commodity-signs.md` (4334 B)
- `growth/social/drafts/SP-02-three-screens.md` (3815 B)
- `growth/social/drafts/SP-03-menu-sales-page.md` (4054 B)
- `growth/social/mockups/posts-read.html` (9093 B)
- `growth/social/mockups/preview.html` (21385 B)
- `growth/social/performance.md` (2480 B)
- `growth/social/response-library.md` (3188 B)
- `ops/FRAMEWORKS.md` (6868 B)
- `ops/OPERATING_SYSTEM.md` (6071 B)
- `ops/decision-log.md` (24371 B)
- `ops/financial-model.md` (3703 B)
- `ops/now.md` (7839 B)
- `ops/ops-procedures.md` (183 B)
- `ops/scorecard.md` (2657 B)
- `ops/sops/deploy.md` (3226 B) — NOTE: describes the older PC-side `wrangler deploy` path; superseded for production releases by the ARCHITECTURE.md runbook (flagged for disposition)
- `ops/sops/sprint-intake.md` (7463 B)
- `research/research-insights.md` (170 B)
- `research/social-sources.md` (2237 B)
- `research/sources.md` (3638 B)
- `sales/qualification-rubric.md` (3830 B)
- `sales/sales-processes.md` (173 B)
- `scripts/scripts-docs.md` (728 B)
- `strategy/30-day-plan.md` (5010 B)
- `strategy/current-pivot.md` (6516 B)
- `strategy/strategy-planning.md` (175 B)

## Class E — binary assets (blob integrity only) (51 files)

- `ii-site/assets/fonts/great-vibes.woff2` (42800 B)
- `ii-site/assets/sample-after.jpg` (184382 B)
- `ii-site/assets/sample-bedroom-after.jpg` (151739 B)
- `ii-site/assets/sample-bedroom-before.jpg` (118755 B)
- `ii-site/assets/sample-before.jpg` (149331 B)
- `ii-site/assets/sample-dining-after.jpg` (153372 B)
- `ii-site/assets/sample-dining-before.jpg` (134399 B)
- `ii-site/assets/sample-kitchen-after.jpg` (163404 B)
- `ii-site/assets/sample-kitchen-before.jpg` (146946 B)
- `ii-site/assets/sample-living-after.jpg` (178844 B)
- `ii-site/assets/sample-living-before.jpg` (143803 B)
- `pivot-site/public/assets/SofritoStudio-logo-transparent.png` (1210124 B)
- `pivot-site/public/fonts/fraunces-variable.woff2` (125024 B)
- `pivot-site/public/fonts/inter-variable.woff2` (72920 B)
- `pivot-site/public/founder.webp` (8068 B)
- `pivot-site/public/image-2.webp` (70204 B)
- `pivot-site/public/image-4.webp` (125326 B)
- `pivot-site/public/image-5.webp` (88722 B)
- `pivot-site/public/images/la_mesa_boricua_nochebuena.jpg` (409957 B)
- `pivot-site/public/images/pins/cta-b01-cover-01.png` (1744632 B)
- `pivot-site/public/images/pins/cta-b01-cover-02.png` (1781448 B)
- `pivot-site/public/images/pins/cta-b01-cover-03.png` (978336 B)
- `pivot-site/public/images/pins/cta-b01-cover-04.png` (1657525 B)
- `pivot-site/public/images/pins/cta-b01-cover-05.png` (2058899 B)
- `pivot-site/public/images/pins/cta-b01-cover-06.png` (1619419 B)
- `pivot-site/public/images/pins/cta-b01-cover-07.png` (1619419 B)
- `pivot-site/public/images/pins/pernil-course-pin.png` (2158785 B)
- `pivot-site/public/images/pins/rec-alcapurrias-pin.png` (1654918 B)
- `pivot-site/public/images/pins/rec-arroz-gandules-pin.png` (1729375 B)
- `pivot-site/public/images/pins/rec-arroz-pin.png` (1432169 B)
- `pivot-site/public/images/pins/rec-coquito-pin.png` (1144812 B)
- `pivot-site/public/images/pins/rec-habichuelas-pin.png` (834221 B)
- `pivot-site/public/images/pins/rec-mofongo-pin.png` (1067634 B)
- `pivot-site/public/images/pins/rec-pastelillos-pin.png` (2285875 B)
- `pivot-site/public/images/pins/rec-tembleque-pin.png` (1028585 B)
- `pivot-site/public/images/pins/rec-tostones-pin.png` (1388367 B)
- `pivot-site/public/images/portfolio/cleanish-mobile.jpg` (87028 B)
- `pivot-site/public/images/portfolio/cleanish.jpg` (485435 B)
- `pivot-site/public/images/portfolio/impossible-interiors.jpg` (381519 B)
- `pivot-site/public/images/portfolio/mise-portal-mobile.jpg` (50330 B)
- `pivot-site/public/images/portfolio/mise-portal.jpg` (362737 B)
- `pivot-site/public/images/portfolio/sinceretoons-mobile.jpg` (60091 B)
- `pivot-site/public/images/portfolio/sinceretoons.jpg` (184305 B)
- `pivot-site/public/images/rec-arroz.jpg` (105626 B)
- `pivot-site/public/images/rec-empanadillas.jpg` (165164 B)
- `pivot-site/public/images/rec-mallorcas.jpg` (131185 B)
- `pivot-site/public/images/rec-pinchos.jpg` (189274 B)
- `pivot-site/public/images/rec-surullitos.jpg` (154461 B)
- `pivot-site/public/images/rec-tembleque.jpg` (86164 B)
- `pivot-site/public/mise-proof-1.png` (461369 B)
- `pivot-site/public/mise-proof-2.png` (53487 B)
