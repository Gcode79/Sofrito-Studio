import { nowIso, sha256Hex } from './http.js';
import { enqueueEmail } from './email.js';

export async function persistPaymentEmails(env, paymentKey, jobs) {
  if (!paymentKey) throw new Error('Payment delivery requires a payment identity');
  const statements = [];
  for (const job of jobs) {
    const id = await sha256Hex(`${paymentKey}:${job.template}`);
    const payload = { ...job, delivery_key: id, emails_sent_id: id, email_log_id: id };
    statements.push(env.DB.prepare(
      `INSERT INTO email_outbox (id, created_at, payload)
       SELECT ?, ?, ? WHERE NOT EXISTS (
         SELECT 1 FROM emails_sent WHERE template = ? AND status IN ('queued','sent')
           AND json_extract(metadata, '$.payment_key') = ?
           AND json_extract(metadata, '$.lead_id') = ?
       ) ON CONFLICT(id) DO NOTHING`
    ).bind(id, nowIso(), JSON.stringify(payload), job.template, paymentKey, job.lead_id || null));
  }
  await env.DB.batch(statements);
}

// Intake counterpart to persistPaymentEmails: the contact, lead and
// founding-application notifications ride the same durable tier, so a
// send whose queue message dies is redelivered by the hourly outbox
// sweep instead of sitting 'queued' until the stale-queued sweep
// terminally fails it. The intake key identifies the intake EVENT
// (callers compose it from the lead id plus, where a resubmission is a
// genuinely new event, the submit key or submission timestamp), so a
// later resubmission still mails while a replay of the same event
// does not duplicate. Suppression mirrors the payment path: a
// queued/sent record for the same intake key + template + lead
// suppresses a re-persist.
export async function persistIntakeEmails(env, intakeKey, jobs, leadInsert = null) {
  if (!intakeKey) throw new Error('Intake delivery requires an intake identity');
  const statements = leadInsert ? [leadInsert] : [];
  for (const job of jobs) {
    const id = await sha256Hex(`${intakeKey}:${job.template}`);
    const payload = {
      ...job,
      metadata: { ...(job.metadata || {}), intake_key: intakeKey },
      delivery_key: id, emails_sent_id: id, email_log_id: id,
    };
    statements.push(env.DB.prepare(
      `INSERT INTO email_outbox (id, created_at, payload)
       SELECT ?, ?, ? WHERE
         ${leadInsert ? "EXISTS (SELECT 1 FROM leads WHERE id = ? AND email = ? AND source = ? AND status = 'new') AND" : ''}
         NOT EXISTS (
         SELECT 1 FROM emails_sent WHERE template = ? AND status IN ('queued','sent')
           AND json_extract(metadata, '$.intake_key') = ?
           AND json_extract(metadata, '$.lead_id') = ?
       ) ON CONFLICT(id) DO NOTHING`
    ).bind(id, nowIso(), JSON.stringify(payload),
      ...(leadInsert ? [job.lead_id, job.data.lead.email, job.data.lead.source] : []),
      job.template, intakeKey, job.lead_id || null));
  }
  return env.DB.batch(statements);
}

export async function dispatchEmailOutbox(env) {
  const rows = await env.DB.prepare(
    `SELECT id, payload FROM email_outbox WHERE dispatched_at IS NULL ORDER BY created_at LIMIT 100`
  ).all();
  for (const row of rows.results || []) {
    // Failure leaves the durable row pending for the next hourly sweep.
    try {
      await enqueueEmail(env, JSON.parse(row.payload));
      await env.DB.prepare(`UPDATE email_outbox SET dispatched_at = ? WHERE id = ?`)
        .bind(nowIso(), row.id).run();
    } catch {
      console.error('email outbox dispatch failed', row.id);
    }
  }
}