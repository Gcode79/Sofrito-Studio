// ============================================================
// Sofrito Studio — email.js
// email.js
// Split from worker.js 2026-10-04. No behavior change.
// ============================================================

import { escapeHtml, substitute, uuid, nowIso, json, fail, sha256Hex } from './http.js';

import abandonedNudge from '../emails/abandoned-nudge.html';
import abandonedNudge2 from '../emails/abandoned-nudge-2.html';
import bookingCancelNotify from '../emails/booking-cancel-notify.html';
import bookingLink from '../emails/booking-link.html';
import bookingNotify from '../emails/booking-notify.html';
import bookingNudge from '../emails/booking-nudge.html';
import disputeNotify from '../emails/dispute-notify.html';
import followUpDay1 from '../emails/follow-up-day1.html';
import followUpDay30 from '../emails/follow-up-day30.html';
import postDeliveryCheckin from '../emails/post-delivery-checkin.html';
import followUpLeadReminder from '../emails/follow-up-lead-reminder.html';
import formConfirm from '../emails/form-confirm.html';
import foundingApplicationAck from '../emails/founding-application-ack.html';
import foundingSlaEscalate from '../emails/founding-sla-escalate.html';
import foundingSlaBreach from '../emails/founding-sla-breach.html';
import foundingApplicationNotify from '../emails/founding-application-notify.html';
import invoicePaidNotify from '../emails/invoice-paid-notify.html';
import invoiceTriggerNotify from '../emails/invoice-trigger-notify.html';
import leadWon from '../emails/lead-won.html';
import leadAcknowledgement from '../emails/lead_acknowledgement.html';
import newLeadNotify from '../emails/new-lead-notify.html';
import onboardingPack from '../emails/onboarding-pack.html';
import paymentFailedNotify from '../emails/payment-failed-notify.html';
import paymentNudge from '../emails/payment-nudge.html';
import priceOverrideNotify from '../emails/price-override-notify.html';
import receipt from '../emails/receipt.html';
import referralInvite from '../emails/referral-invite.html';
import refundNotify from '../emails/refund-notify.html';
import revenueNotify from '../emails/revenue-notify.html';
import sessionReminder from '../emails/session-reminder.html';
import unbilledFinalNotify from '../emails/unbilled-final-notify.html';
import unbookedSessionNotify from '../emails/unbooked-session-notify.html';
import welcome1 from '../emails/welcome-1.html';
import welcome2 from '../emails/welcome-2.html';
import welcome3 from '../emails/welcome-3.html';

const REPO_EMAIL_TEMPLATES = Object.freeze({
  'abandoned-nudge.html': abandonedNudge,
  'abandoned-nudge-2.html': abandonedNudge2,
  'booking-cancel-notify.html': bookingCancelNotify,
  'booking-link.html': bookingLink,
  'booking-notify.html': bookingNotify,
  'booking-nudge.html': bookingNudge,
  'dispute-notify.html': disputeNotify,
  'follow-up-day1.html': followUpDay1,
  'follow-up-day30.html': followUpDay30,
  'post-delivery-checkin.html': postDeliveryCheckin,
  'follow-up-lead-reminder.html': followUpLeadReminder,
  'form-confirm.html': formConfirm,
  'founding-application-ack.html': foundingApplicationAck,
  'founding-application-notify.html': foundingApplicationNotify,
  'founding-sla-escalate.html': foundingSlaEscalate,
  'founding-sla-breach.html': foundingSlaBreach,
  'invoice-paid-notify.html': invoicePaidNotify,
  'invoice-trigger-notify.html': invoiceTriggerNotify,
  'lead-won.html': leadWon,
  'lead_acknowledgement.html': leadAcknowledgement,
  'new-lead-notify.html': newLeadNotify,
  'onboarding-pack.html': onboardingPack,
  'payment-failed-notify.html': paymentFailedNotify,
  'payment-nudge.html': paymentNudge,
  'price-override-notify.html': priceOverrideNotify,
  'receipt.html': receipt,
  'referral-invite.html': referralInvite,
  'refund-notify.html': refundNotify,
  'revenue-notify.html': revenueNotify,
  'session-reminder.html': sessionReminder,
  'unbilled-final-notify.html': unbilledFinalNotify,
  'unbooked-session-notify.html': unbookedSessionNotify,
  'welcome-1.html': welcome1,
  'welcome-2.html': welcome2,
  'welcome-3.html': welcome3,
});

// ------------------------------------------------------------
// Queue helpers
// ------------------------------------------------------------
async function trackEmailQueued(env, job) {
  const tracked = {
    ...job,
    emails_sent_id: job.emails_sent_id || uuid(),
    email_log_id: job.email_log_id || uuid(),
  };
  const metadata = JSON.stringify({
    ...(job.metadata || {}),
    ...(job.lead_id ? { lead_id: job.lead_id } : {}),
    // Pairing key: lets the stale-queued sweep find this row's email_log
    // twin exactly, instead of guessing by lead and template.
    email_log_id: tracked.email_log_id,
  });
  const templateName = job.template || job.log_type || 'direct-email';
  const logType = job.log_type || job.template || 'direct_email';

  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT OR IGNORE INTO emails_sent (id, created_at, to_email, template, subject, status, metadata)
         VALUES (?, ?, ?, ?, ?, 'queued', ?)`
      )
        .bind(tracked.emails_sent_id, nowIso(), job.to, templateName, job.subject, metadata),
      env.DB.prepare(
        `INSERT OR IGNORE INTO email_log (id, created_at, lead_id, type, status)
         VALUES (?, ?, ?, ?, 'queued')`
      )
        .bind(tracked.email_log_id, nowIso(), job.log_lead_id || job.lead_id || 'system', logType),
    ]);
  } catch (e) {
    console.error('email tracking insert failed', logType, e.message);
    if (job.delivery_key) throw e;
  }

  return tracked;
}

async function updateEmailTracking(env, job, result, providerId = null) {
  const status = result.ok ? 'sent' : 'failed';
  const error = result.ok ? null : String(result.error || `resend_${result.status || 0}`).slice(0, 500);
  try {
    const updates = [];
    // Finding 2 fix: 'sent' is terminal. A queue ack failure observed after
    // the consumer already delivered must not overwrite sent->failed, or a
    // later replay defeats the redelivery suppression and can email twice.
    const sentGuard = status === 'failed' ? ` AND status != 'sent'` : '';
    if (job.emails_sent_id) {
      updates.push(
        env.DB.prepare(
          `UPDATE emails_sent SET status = ?, provider_id = ? WHERE id = ?${sentGuard}`
        )
          .bind(status, providerId, job.emails_sent_id)
      );
    }
    if (job.email_log_id) {
      updates.push(
        env.DB.prepare(
          `UPDATE email_log SET status = ?, provider_id = ?, error = ? WHERE id = ?${sentGuard}`
        )
          .bind(status, providerId, error, job.email_log_id)
      );
    }
    if (updates.length) await env.DB.batch(updates);
  } catch (e) {
    console.error('email tracking update failed', job.log_type || job.template || 'direct_email', e.message);
    if (job.delivery_key) throw e;
  }
}

async function enqueueEmail(env, job) {
  const tracked = await trackEmailQueued(env, job);
  try {
    await env.EMAIL_QUEUE.send(tracked);
  } catch (e) {
    await updateEmailTracking(env, tracked, { ok: false, error: `queue: ${e.message}` });
    throw e;
  }
}

async function enqueueWebhook(env, topic, payload) {
  await env.WEBHOOK_QUEUE.send({ topic, payload, ts: nowIso() });
}

const TIKTOK_PIXEL_ID = 'DAD07T3C77U98E0UK9L0';

async function tiktokTrack(env, { event, eventId, user, page, contents, value, currency, ip, userAgent }) {
  const token = env.TIKTOK_EVENTS_TOKEN;
  if (!token) return;
  try {
    const norm = {};
    if (user.email) norm.email = await sha256Hex(String(user.email).trim().toLowerCase());
    if (user.phone_number) norm.phone_number = await sha256Hex(String(user.phone_number).replace(/\D/g, ''));
    if (user.external_id) norm.external_id = await sha256Hex(String(user.external_id));
    const context = {};
    if (page) context.page = { url: page };
    if (ip) context.ip = ip;
    if (userAgent) context.user_agent = userAgent;
    const res = await fetch('https://business-api.tiktok.com/open_api/v1.3/event/track/', {
      method: 'POST',
      headers: { 'Access-Token': token, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        event_source: 'web',
        event_source_id: TIKTOK_PIXEL_ID,
        data: [{
          event,
          event_id: eventId,
          event_time: Math.floor(Date.now() / 1000),
          ...(env.TIKTOK_TEST_EVENT_CODE ? { test_event_code: env.TIKTOK_TEST_EVENT_CODE } : {}),
          user: norm,
          ...(Object.keys(context).length ? { context } : {}),
          properties: {
            contents,
            value: value || 0,
            currency: currency || 'USD',
          },
        }],
      }),
    });
    const body = await res.text();
    if (!res.ok) console.error('tiktok events api failed', res.status, body);
  } catch (e) {
    console.error('tiktok events api error', e.message || e);
  }
}

async function sendResend(env, { to, subject, html, idempotencyKey }) {
  const key = env.RESEND_API_KEY;
  if (!key) return { ok: false, status: 503, body: '{}' };
  // Idempotency-Key makes queue redeliveries safe: the same job retried
  // within Resend's 24h window will not send twice. The key must be stable
  // per job — callers pass job.emails_sent_id (generated once at enqueue).
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      from: `${env.RESEND_FROM_NAME} <${env.RESEND_FROM}>`,
      to: [to],
      subject,
      html,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.text();
  return { ok: res.ok, status: res.status, body };
}

// Email retry policy (2026-12-04): provider failures are classified the
// same way processWebhookMessage already classifies webhook failures.
//   - Permanent (4xx except 429): retrying cannot help. The failure is
//     recorded with its provider code and the message is ACKNOWLEDGED —
//     never requeued, never dead-lettered. (The historical defect: a 422
//     was thrown like a transient error, and the drip's sentAlready check
//     ignores 'failed' rows, so the hourly cron re-enqueued the same step
//     forever — 10,337 failed sends to 19 recipients, Sep-Oct 2026.)
//   - Transient (429, 5xx, network): throw so the queue retries, with a
//     bounded backoff delay, up to EMAIL_MAX_ATTEMPTS deliveries in total
//     (the initial delivery + the queue's max_retries = 3). At the ceiling
//     the message is acknowledged and the row already in the log as
//     'failed' with the provider code is the terminal record — recoverable
//     by hand, never silently dropped.
const EMAIL_MAX_ATTEMPTS = 4;
const isPermanentEmailStatus = (status) => status >= 400 && status < 500 && status !== 429;
const emailRetryDelaySeconds = (attempts) => Math.min(60 * 2 ** (attempts - 1), 900);

async function processEmailMessage(env, job, attempts = 1) {
  // Redelivery suppression: if this delivery identity already sent,
  // skip. The outbox's stable IDs make this check reliable.
  if (job.delivery_key) {
    const sent = await env.DB.prepare(`SELECT 1 FROM emails_sent WHERE id = ? AND status = 'sent'`)
      .bind(job.emails_sent_id).first();
    if (sent) return;
  }
  let result = null;
  try {
    const kvOverride = await env.CONFIG.get(`templates/emails/${job.template}`);
    // job.html is the escape hatch for server-composed bodies (pipeline
    // digest); template registry otherwise. Without this, the digest would
    // send only the fallback subject line and the founder would get no numbers.
    const htmlRaw = kvOverride || REPO_EMAIL_TEMPLATES[job.template] || job.html;
    const html = substitute(htmlRaw || `<p>${escapeHtml(job.subject)}</p>`, { ...job.data, siteUrl: env.SITE_URL || '' });
    result = await sendResend(env, {
      to: job.to,
      subject: job.subject,
      html,
      // Stable per job (generated once at enqueue): redeliveries dedupe at Resend.
      idempotencyKey: job.emails_sent_id || job.id || null,
    });
    let providerId = null;
    if (result.ok) {
      try {
        providerId = JSON.parse(result.body).id || null;
      } catch {
        providerId = null;
      }
    }
    await updateEmailTracking(env, job, result, providerId);
    if (!result.ok) {
      const status = result.status || 0;
      if (isPermanentEmailStatus(status)) {
        console.error(`email: permanent failure ${status} template=${job.template || job.log_type || 'direct'}`);
        return;
      }
      if (attempts >= EMAIL_MAX_ATTEMPTS) {
        console.error(`email: retry ceiling reached (${attempts}/${EMAIL_MAX_ATTEMPTS}) status ${status} template=${job.template || job.log_type || 'direct'}`);
        return;
      }
      const err = new Error(`resend ${status}`);
      err.retryDelaySeconds = emailRetryDelaySeconds(attempts);
      throw err;
    }
  } catch (e) {
    if (!result) {
      // No provider response at all (network error, abort, missing key):
      // transient by class, under the same bounded policy.
      await updateEmailTracking(env, job, { ok: false, error: e.message });
      if (attempts >= EMAIL_MAX_ATTEMPTS) {
        console.error(`email: retry ceiling reached (${attempts}/${EMAIL_MAX_ATTEMPTS}) network error template=${job.template || job.log_type || 'direct'}`);
        return;
      }
      if (e.retryDelaySeconds == null) e.retryDelaySeconds = emailRetryDelaySeconds(attempts);
    }
    throw e;
  }
}

// Stale-queued sweep (2026-12-04): a row that sits at 'queued' was enqueued
// but never processed to a terminal state (its queue message died before
// the consumer could record an outcome — 132 such rows sat silently from
// Sep-Oct 2026). Past QUEUED_STALE_MS the row is surfaced as its own
// failure class, 'stuck_queued', in the log instead of sitting silently.
// Runs on the hourly cron beside the outbox sweep.
const QUEUED_STALE_MS = 6 * 3600 * 1000;
async function sweepStaleQueuedEmails(env) {
  const cutoff = new Date(Date.now() - QUEUED_STALE_MS).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT id, metadata FROM emails_sent WHERE status = 'queued' AND created_at < ? LIMIT 500`
  )
    .bind(cutoff)
    .all();
  if (!results?.length) return 0;
  const updates = [];
  for (const row of results) {
    updates.push(
      env.DB.prepare(`UPDATE emails_sent SET status = 'failed' WHERE id = ? AND status = 'queued'`).bind(row.id)
    );
    let logId = null;
    try {
      logId = JSON.parse(row.metadata || '{}').email_log_id || null;
    } catch {
      logId = null;
    }
    if (logId) {
      updates.push(
        env.DB.prepare(`UPDATE email_log SET status = 'failed', error = 'stuck_queued' WHERE id = ? AND status = 'queued'`).bind(logId)
      );
    }
  }
  await env.DB.batch(updates);
  console.error(`email sweep: ${results.length} row(s) stuck in 'queued' past 6h marked failed (class: stuck_queued)`);
  return results.length;
}

async function processWebhookMessage(env, job) {
  const url = env.WEBHOOK_URL;
  if (!url) {
    // Explicit opt-out is quiet; a missing URL without the flag is a
    // misconfiguration and must be loud, never a silent drop.
    if (env.WEBHOOK_DISABLED === 'true') {
      console.log('webhook: disabled by WEBHOOK_DISABLED flag, skipping');
      return;
    }
    throw new Error('webhook: WEBHOOK_URL is not set and WEBHOOK_DISABLED is not true');
  }
  // POST the flat payload (the lead object) so Zapier sees name/email/score at
  // the top level — not wrapped under { topic, payload, ts }.
  const id = job.payload?.id ?? job.id;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(job.payload),
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      console.log(`webhook: POST ${res.status} topic=${job.topic} id=${id}`);
      return;
    }
    const body = await res.text().catch(() => '');
    if (res.status === 429 || res.status >= 500) {
      // Retryable: throw so the queue retries with backoff, then dead-letters.
      // Never silently acknowledge a delivery that did not happen.
      const err = new Error(`webhook: retryable status ${res.status} topic=${job.topic} id=${id}`);
      err.retryable = true;
      throw err;
    }
    // Permanent client error: retrying cannot help. Loud log, acknowledged.
    console.error(`webhook: permanent failure ${res.status} topic=${job.topic} id=${id} body=${body.slice(0, 200)}`);
  } catch (e) {
    // Network errors, aborts, and retryable statuses all land here: rethrow
    // so the queue consumer retries, then routes to the dead-letter queue.
    if (!e.retryable) console.error('webhook: delivery failed', e.message);
    throw e;
  }
}


async function sentAlready(env, template, leadId) {
  // 'failed' suppresses too (containment 2026-12-16): a failed row is the
  // TERMINAL record of its enqueue — permanent failures are acknowledged
  // immediately and transient failures at the bounded retry ceiling (see
  // the retry policy above). Before this change the drip re-enqueued the
  // step hourly under a fresh id, resurrecting terminal failures forever
  // (12,899 failed rows in production). Scheduler cycles never resurrect
  // a terminal failure; recovery is manual, from the recorded row.
  const row = await env.DB.prepare(
    `SELECT 1 FROM emails_sent WHERE template = ? AND json_extract(metadata, '$.lead_id') = ? AND status IN ('queued','sent','failed') LIMIT 1`
  )
    .bind(template, leadId)
    .first();
  return !!row;
}

async function emailRecordedByEvent(env, template, eventId) {
  // Same containment as sentAlready: a terminal 'failed' record counts
  // as recorded — scheduler-driven consumers must not re-enqueue it.
  const row = await env.DB.prepare(
    `SELECT 1 FROM emails_sent WHERE template = ? AND json_extract(metadata, '$.event_id') = ? AND status IN ('queued','sent','failed') LIMIT 1`
  )
    .bind(template, eventId)
    .first();
  return !!row;
}

// Per-payment email idempotency. Receipt/booking sends are keyed on the
// Stripe session id from the first delivery onward: redeliveries of the same
// event share the key (no duplicates), and a genuine repurchase carries a new
// session id (mails again).
async function sentPaymentEmailAlready(env, template, leadId, paymentKey) {
  const row = await env.DB.prepare(
    `SELECT 1 FROM emails_sent WHERE template = ? AND json_extract(metadata, '$.lead_id') = ? AND json_extract(metadata, '$.payment_key') = ? AND status IN ('queued','sent') LIMIT 1`
  )
    .bind(template, leadId, paymentKey)
    .first();
  return !!row;
}

// Store the paid amount and payment identity in the same update. A missing
// migration must fail the webhook so Stripe retries after it is applied.
// A new payment also resets the credit basis (migration 0023): refunds
// and disputes against the PREVIOUS payment must not shrink or suspend
// this payment's credit. The reset rides the same guarded update, so a
// redelivery of an already-processed payment cannot wipe a refund that
// landed against it in the meantime.
async function updateLeadPaidState(env, leadId, paidAt, amountCents, paymentIntent, paymentKey) {
  const id = typeof paymentIntent === 'string' ? paymentIntent : paymentIntent?.id;
  const key = paymentKey || id;
  if (!key || !Number.isFinite(paidAt)) throw new Error('Payment identity and timestamp are required');
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE leads SET status = 'paid', paid_at = ?, paid_amount_cents = ?, stripe_payment_intent_id = ?,
         refunded_amount_cents = 0, dispute_open = 0
       WHERE id = ? AND (paid_at IS NULL OR paid_at <= ?)
         AND NOT EXISTS (SELECT 1 FROM stripe_payments WHERE id = ?)`
    ).bind(paidAt, amountCents, id || null, leadId, paidAt, key),
    env.DB.prepare(`INSERT INTO stripe_payments (id, lead_id, paid_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING`)
      .bind(key, leadId, paidAt),
  ]);
}

// P2-3 reader: the amount the lead actually paid, or null when unknown
// (pre-existing paid rows, or the column absent pre-migration). Callers fall
// back to getSessionPriceCents(env).
// Credit basis: what the lead paid, what came back out, and whether
// the funds are currently pulled by an open dispute (migration 0023,
// maintained by the refund/dispute handlers). Before that migration
// lands the extra columns are absent — fall back to the paid amount
// alone (the pre-0023 behavior) rather than failing the read, the
// same schema tolerance getLeadPaidAmountCents has always had.
// FAIL-SAFE (GPT residual finding): the legacy fallback is ONLY for
// the genuine pre-schema error (the basis columns do not exist yet).
// Any OTHER read failure returns readFailed — the resolver treats
// it as ambiguous, because a failed read must never silently
// authorize full credit the way the old broad catch did (it
// returned the paid amount with refunded=0 / disputeOpen=false on
// every error, including post-migration D1 failures).
async function getLeadCreditBasis(env, leadId) {
  if (!leadId) return null;
  try {
    const row = await env.DB.prepare(
      `SELECT paid_amount_cents, refunded_amount_cents, dispute_open FROM leads WHERE id = ? LIMIT 1`
    )
      .bind(leadId)
      .first();
    if (!row) return null;
    const paid = Number(row.paid_amount_cents);
    const refunded = Number(row.refunded_amount_cents);
    return {
      paid: Number.isFinite(paid) && paid > 0 ? Math.round(paid) : null,
      refunded: Number.isFinite(refunded) && refunded > 0 ? Math.round(refunded) : 0,
      disputeOpen: Number(row.dispute_open) === 1,
    };
  } catch (e) {
    if (/no such column/i.test(String((e && e.message) || e))) {
      return { paid: await getLeadPaidAmountCents(env, leadId), refunded: 0, disputeOpen: false };
    }
    console.error('credit basis read failed; treating as ambiguous', leadId, e.message);
    return { paid: null, refunded: 0, disputeOpen: false, readFailed: true };
  }
}

// Verified session credit: the amount a lead VERIFIABLY paid for
// their Session and still RETAINS (leads.paid_amount_cents minus
// leads.refunded_amount_cents — refunds and lost disputes reduce the
// basis as their events land). Returns { cents, ambiguous }:
// - retained amount on record -> { retained amount, false }
// - the payment was returned in full (refund, or dispute closed
//   lost) -> { 0, false }: no credit remains, and nothing is left
//   to reconcile — the full price is simply due.
// - a dispute is OPEN against the payment -> { 0, true, suspended:
//   true } AMBIGUOUS: the funds are pulled while the dispute runs,
//   so the credit suspends exactly like an unverified amount; the
//   dispute's close restores it (won) or voids it (lost).
// - a paid state exists (caller passes hasPaidState) but NO verified
//   amount -> { 0, true } AMBIGUOUS: the caller must not assume the
//   current price was paid; route to founder reconciliation.
// - the basis READ FAILED (any error other than the pre-0023 schema
//   absence) -> { 0, true } AMBIGUOUS: a failed read proves nothing
//   about the money, so it can never authorize credit.
// - no paid state and no amount -> { 0, false } (never paid: no
//   credit, and nothing to reconcile).
// The current KV price is NEVER a substitute for a past payment.
async function resolveSessionCreditCents(env, leadId, hasPaidState) {
  const basis = await getLeadCreditBasis(env, leadId);
  if (basis && basis.readFailed) return { cents: 0, ambiguous: true };
  if (basis && basis.paid) {
    const retained = basis.paid - basis.refunded;
    if (retained <= 0) return { cents: 0, ambiguous: false };
    if (basis.disputeOpen) return { cents: 0, ambiguous: true, suspended: true };
    return { cents: retained, ambiguous: false };
  }
  return { cents: 0, ambiguous: !!hasPaidState };
}
async function getLeadPaidAmountCents(env, leadId) {
  if (!leadId) return null;
  try {
    const row = await env.DB.prepare(
      `SELECT paid_amount_cents FROM leads WHERE id = ? LIMIT 1`
    )
      .bind(leadId)
      .first();
    const v = Number(row && row.paid_amount_cents);
    return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  } catch (e) {
    return null;
  }
}
export {
  REPO_EMAIL_TEMPLATES,
  trackEmailQueued,
  updateEmailTracking,
  enqueueEmail,
  enqueueWebhook,
  tiktokTrack,
  sendResend,
  processEmailMessage,
  processWebhookMessage,
  sweepStaleQueuedEmails,
  sentAlready,
  emailRecordedByEvent,
  sentPaymentEmailAlready,
  updateLeadPaidState,
  getLeadPaidAmountCents,
  resolveSessionCreditCents,
};
