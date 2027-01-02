# Form completion census (MER-105, Sofrito leg)

Repo-side inventory of every customer-facing form path on sofritostudio.com. For each path:
validation, endpoint, persistence, delivery (what is sent, to whom), and acknowledgement (what the
customer sees). Status: **OK** (every stage evidenced), **GAP** (a stage is missing or a promise has no
delivery path), **DEAD** (code with no reachable form).

Scope: repo evidence only, at branch head after `9002bd1`. Live inbox and delivery legs (real mail
arriving, real Stripe and Calendly runs) are **out of scope** and belong to the QA lane.

Line numbers refer to `pivot-site/` at this head.

## Summary

| # | Path | Endpoint | Status | Gaps |
|---|------|----------|--------|------|
| P1 | Homepage Front-Door Check | `POST /api/contact` | GAP | G1 |
| P2 | Standalone Front-Door Check (`/quiz`) | `POST /api/contact` | GAP | G1 |
| P3 | Founding application | `POST /api/founding-application` | OK (G3 copy) | G3 |
| P4 | Contact form (`#contact-form`) | `POST /api/contact` | DEAD | G4 |
| P5 | Guide subscribe (`#guide-form`) | `POST /api/newsletter` | GAP | G5, G6 |
| P6 | Partner signup | `POST /api/partners/signup` | GAP | G7 |

Out of the census, not customer forms: `POST /api/lead` (Zapier integration; no front-end caller),
`POST /api/events` and `POST /api/partners/click` (analytics beacons, no user-entered data),
Stripe hosted checkout and Calendly (external, covered by the checkout-status work).

---

## P1 — Homepage Front-Door Check

- **Surface:** `public/index.html`, Front-Door Check widget. Send button `fq-send-btn` L1238. Fetch L1250, `source: "front-door-check"`.
- **Validation (client):** name required (L1241 area), email pattern, Turnstile token required before send.
- **Validation (server):** `handleContact` (`src/worker.js` L498): name, email pattern, message of at least 10 characters (L509). Turnstile enforced for new submissions (L635).
- **Endpoint:** `POST /api/contact`.
- **Persistence:** `leads` row, `channel = contact_form`, via `handleContact`. Intake emails persisted to the outbox before acknowledgement (`persistIntakeEmails`, L~690).
- **Delivery:** `form-confirm.html` to the customer (L696); `new-lead-notify.html` to the owner; `lead.new` webhook.
- **Acknowledgement:** `index.html` L1256: "Your answers are in. The free audit goes to {email} — keep an eye on that inbox."
- **Status:** GAP. See **G1**.

## P2 — Standalone Front-Door Check (`/quiz`)

- **Surface:** `public/quiz.html`. Fetch L231, `source: "front-door-check-standalone"`, with a `submit_key` for idempotent retries. `test_mode` leads are recorded but get no delivery.
- **Validation:** same as P1, plus `submit_key` format (422 "Please reload the quiz and try again." on a bad key).
- **Endpoint, persistence, delivery:** as P1. The `quiz_<hash>` lead id makes retries idempotent. Same `form-confirm` and owner notify.
- **Acknowledgement:** the same promise as P1, in four places: the lede (`quiz.html` L82, "the full audit ... is free"), the email label (L106, "where the audit goes"), the submit button (L109, "get the free audit"), and the success text (L259–260, "Your audit request was received.").
- **Status:** GAP. See **G1**.

## P3 — Founding application

- **Surface:** `public/index.html`, founding form. Fetch L1058. Payload includes Turnstile token, `ref_code`, business type, showcase link.
- **Validation:** `handleFoundingApplication` (`src/worker.js` L384): Turnstile (L403), name and email, business name, showcase link, business type, phone format. Each failure returns a specific message.
- **Endpoint:** `POST /api/founding-application`.
- **Persistence:** `leads` row with the `founding_` id prefix. Duplicate submissions return `duplicate: true` and update notes without creating a second row.
- **Delivery:** `founding-application-notify.html` to the owner (L479, carries the two-business-day review promise); `founding-application-ack.html` to the applicant (L487, carries the reply promise); `lead.new` webhook. Both emails are persisted before acknowledgement.
- **Acknowledgement:** success panel on submit; server error text is shown through `data.error` (index L1066).
- **SLA:** the two-business-day reply promise is enforced in code (escalation after 1 business day, breach flag after 2; see `ops/decision-log.md`).
- **Status:** OK, with copy note **G3**.

## P4 — Contact form (`#contact-form`)

- **Surface:** none. No page contains an element with `id="contact-form"`.
- **Code:** `public/js/site.js` L305–330 builds a payload and posts to `/contact`. It returns early when the form is absent (`if (!form) return;`).
- **Latent defect:** the payload has no `turnstile_token`. The server's Turnstile gate (`handleContact` L635) would reject every new submission if this form were ever added without changing the payload.
- **Status:** DEAD. See **G4**.

## P5 — Guide subscribe (`#guide-form`)

- **Surface:** `public/js/site.js` L264–300. Posts to `/api/newsletter` (L277).
- **Validation:** email pattern (`handleNewsletter`, `src/worker.js` L750).
- **Endpoint:** `POST /api/newsletter`.
- **Persistence:** `newsletter_subscribers` row, `INSERT OR IGNORE` (L759).
- **Delivery:** Buttondown subscribe (L770). A Buttondown failure is logged, and the handler still returns `ok: true` because the D1 row is already written. No confirmation email.
- **Acknowledgement:** `site.js` L285: "Thanks — you're subscribed. We'll email you when the guide is ready."
- **Bot and abuse protection:** none. `handleNewsletter` has no Turnstile and no rate limit.
- **Status:** GAP. See **G5** and **G6**.

## P6 — Partner signup

- **Surface:** `public/partners.html`. Fetch L223.
- **Validation:** `handlePartnerSignup` (`src/lib/affiliates.js` L71): Turnstile, name, email pattern, payout method, rate limit of 10 per minute per IP.
- **Endpoint:** `POST /api/partners/signup`.
- **Persistence:** `affiliates` row with a generated code. A returning email gets its existing code back (`returning: true`).
- **Delivery:** `enqueueEmail` to the owner only, "New partner signup" (L134). **No confirmation email to the applicant.**
- **Acknowledgement:** the code and referral link are shown on the page (`partners.html` L238–241). They are not sent anywhere else.
- **Status:** GAP. See **G7**.

---

## Gaps and exact locations

**G1 — RESOLVED (owner decision, 2027-01-02): the owner delivers the quiz audit.**
Decision: every quiz submission is answered by hello@sofritostudio.com within one business day, written from the answers and the site. No template posing as an audit. Until that path is built and proven, the quiz promises only the reply time.
Applied: arrival and delivery-time wording removed from `index.html` (quiz form, status text) and `quiz.html` (submit label, email label, success text). Now: "We'll reply within one business day." Guard: `tests/quiz-copy-promises.test.mjs`.
What backs the promise today: each contact lead is inserted with status `new`, and the owner is notified at intake (`new-lead-notify.html`). A "24h follow-up needed" reminder goes to the owner for any lead still `new` after one day (`runLeadAutomations`). Neither enforces a business-day deadline: a Friday submission gets its reminder Saturday, and nothing escalates on Monday. Business-day escalation for quiz leads is not built; add it only if the owner asks.

Original finding (kept for the record): 
The customer is told "The free audit goes to {email} — keep an eye on that inbox" (`index.html` L1256) and "Sent — your free audit is on its way" (`index.html` L1255, L1259). The standalone quiz makes the same promise at `quiz.html` L106, L109, and L259–260. The only automated mail is `form-confirm.html` ("We received your message"). No audit email template exists in `src/emails/`, and `ops/sops/standalone-quiz.md` does not describe audit delivery. Either a documented manual delivery step with an SLA, or an automated audit email, is needed. Writing the audit content is creative work: **owner decision**. Until then the copy overpromises.

**G3 — Refusal messages read like success (P1, P2, P3, P6). Minor copy.**
The rate-limit refusals say "You just sent a message. Reply and I will get back to you soon." (`src/worker.js` L618 and L650, 429), "You just submitted. Check your inbox." (founding, `src/worker.js` L430, 429), and "You just signed up. Check your inbox." (`src/lib/affiliates.js` L97, 429). Each reads as a success to a customer who was refused. Proposed: "Too many attempts from this connection. Please wait a few minutes and try again." Copy change: **owner approval**.

**G4 — Dead contact-form handler (P4). Remove or fix before reuse.**
`public/js/site.js` L305–330 has no matching form and cannot run. It also omits `turnstile_token`, so it would fail if reinstated. Removing it is a deletion; recorded here, not changed.

**G5 — No bot or abuse protection on the newsletter endpoint (P5).**
`handleNewsletter` (`src/worker.js` L750) has no Turnstile and no rate limit, unlike `/api/contact` and `/api/founding-application`. Anyone can post to it. Proposed: the same Turnstile gate and per-IP limit as `/api/contact`. Change: **owner approval** (it touches a public endpoint).

**G6 — The guide promise has no delivery path (P5).**
`site.js` L285 promises "We'll email you when the guide is ready." The repo has no guide template, no guide-delivery automation, and no confirmation email. The deployed honest-copy commit (`582f1b0`) says no guide email is sent yet. Either ship the guide drip (needs content and owner creative acceptance) or reword the acknowledgement to say what actually happens.

**G7 — Partners get no confirmation email (P6).**
A partner's referral code and link appear only on the page (`partners.html` L238–241). Nothing is emailed to the applicant, so a closed tab loses the link unless the applicant recovers it by signing up again. Proposed: a confirmation template carrying the code and link (`affiliates.js`, same enqueue pattern as the owner notify). Change: **owner approval** (new customer email, copy).

## Not gaps (checked)

- Every customer form validates on the server, not only in the browser.
- Every persisted path writes its intake emails to the outbox before acknowledging (P1, P2, P3). Retries are idempotent (`submit_key` for P2; duplicate check for P3).
- Test leads (`test_mode`) get no delivery.
- Owner-facing notification failures do not block the customer acknowledgement (durable outbox).
- `/api/lead` has no customer-facing caller. The route is a Zapier integration, not a form. Not a gap.

## Decisions recorded (2027-01-02)

- **Quiz audit (G1):** the owner delivers it, with a reply within one business day. Copy now promises only that. See G1 above.
- **Post-delivery check-in (MER-019):** no testimonial ask. The day-30 follow-up is the one reflection request, and a second ask would spend it. The check-in stays a check-in. The guard in `tests/post-delivery-checkin.test.mjs` now fails on any reflection, reference, quote, or "share your" wording.
