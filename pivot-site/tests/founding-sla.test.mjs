// Founding two-business-day reply promise: business-day math + enforcement.
// Run from pivot-site/:
//   node --import ./tests/html-loader.mjs --test tests/founding-sla.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { addBusinessDays } from '../src/lib/pure.js';
import { runFoundingSla } from '../src/lib/automations.js';

// Seeded wall-clock times in Hawaii (UTC-10, no DST).
const hst = (s) => Date.parse(`${s}:00-10:00`);
const iso = (ms) => new Date(ms).toISOString();
const label = (ms) => new Date(ms - 10 * 3600000).toISOString().replace('.000Z', ' HST').replace('T', ' ');

// Calendar check for the seeded dates (2026-12-25 is a Friday).
test('seed calendar: 2026-12-25 Fri, 26 Sat, 27 Sun, 28 Mon, 31 Thu', () => {
  const dow = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();
  assert.equal(dow('2026-12-25'), 5);
  assert.equal(dow('2026-12-26'), 6);
  assert.equal(dow('2026-12-27'), 0);
  assert.equal(dow('2026-12-28'), 1);
  assert.equal(dow('2026-12-31'), 4);
});

test('Friday 10:00 + 1 business day = Monday 10:00 (skips the weekend)', () => {
  assert.equal(iso(addBusinessDays(hst('2026-12-25T10:00'), 1)), iso(hst('2026-12-28T10:00')));
});

test('Friday 10:00 + 2 business days = Tuesday 10:00', () => {
  assert.equal(iso(addBusinessDays(hst('2026-12-25T10:00'), 2)), iso(hst('2026-12-29T10:00')));
});

test('Friday 23:30 + 1 business day = Monday 23:30 (late Friday, no early Saturday deadline)', () => {
  assert.equal(iso(addBusinessDays(hst('2026-12-25T23:30'), 1)), iso(hst('2026-12-28T23:30')));
});

test('Saturday 10:00 + 1 business day = Monday 10:00 (weekend submission starts Monday)', () => {
  assert.equal(iso(addBusinessDays(hst('2026-12-26T10:00'), 1)), iso(hst('2026-12-28T10:00')));
});

test('Sunday 10:00 + 2 business days = Tuesday 10:00', () => {
  assert.equal(iso(addBusinessDays(hst('2026-12-27T10:00'), 2)), iso(hst('2026-12-29T10:00')));
});

test('Thursday 10:00 + 2 business days = Monday 10:00 (crosses the weekend)', () => {
  assert.equal(iso(addBusinessDays(hst('2026-12-24T10:00'), 2)), iso(hst('2026-12-28T10:00')));
});

test('0 business days returns the start instant', () => {
  assert.equal(addBusinessDays(hst('2026-12-25T10:00'), 0), hst('2026-12-25T10:00'));
});

test('known gap documented: a public holiday (2027-01-01) is counted as a business day', () => {
  // Thursday 2026-12-31 10:00 + 1 = Friday 2027-01-01 10:00. Holidays not modeled.
  assert.equal(iso(addBusinessDays(hst('2026-12-31T10:00'), 1)), iso(hst('2027-01-01T10:00')));
});

// ------------------------------------------------------------ enforcement
function makeEnv(rows, alreadySent = []) {
  const sent = new Set(alreadySent); // `${template}|${leadId}`
  const emailJobs = [];
  const webhooks = [];
  const statements = [];
  return {
    emailJobs,
    webhooks,
    statements,
    SITE_URL: 'https://sofritostudio.com',
    NOTIFICATION_EMAIL: 'owner@sofritostudio.test',
    DB: {
      prepare(sql) {
        const q = {
          sql,
          bind(...params) {
            return {
              first: async () => (sql.includes('FROM emails_sent') && sent.has(`${params[0]}|${params[1]}`) ? { 1: 1 } : null),
              run: async () => ({ success: true, meta: { changes: 1 } }),
            };
          },
          all: async () => ({ results: sql.includes("channel = 'founding_application'") ? rows : [] }),
          first: async () => null,
          run: async () => ({ success: true, meta: { changes: 1 } }),
        };
        statements.push(sql);
        return q;
      },
    },
    EMAIL_QUEUE: {
      async send(job) {
        emailJobs.push(job);
        sent.add(`${job.template}|${job.lead_id}`); // mirror emails_sent recording
      },
    },
    WEBHOOK_QUEUE: {
      async send(msg) {
        webhooks.push(msg);
      },
    },
  };
}

// Applicant created Fri 2026-12-25 10:00 HST.
// Escalation due Mon 2026-12-28 10:00 HST; breach due Tue 2026-12-29 10:00 HST.
const APPLICANT = {
  id: 'founding_sla_fixture01',
  created_at: iso(hst('2026-12-25T10:00')),
  name: 'Seeded Applicant',
  email: 'applicant@example.test',
  business_name: 'Seeded Taqueria',
};

test('before the 1-business-day mark: nothing is sent', async () => {
  const env = makeEnv([APPLICANT]);
  await runFoundingSla(env, hst('2026-12-28T09:59'));
  assert.equal(env.emailJobs.length, 0);
  assert.equal(env.webhooks.length, 0);
});

test('past 1 business day, before 2: founder escalation only, no breach', async () => {
  const env = makeEnv([APPLICANT]);
  await runFoundingSla(env, hst('2026-12-28T11:00'));
  assert.equal(env.emailJobs.length, 1);
  assert.equal(env.emailJobs[0].template, 'founding-sla-escalate.html');
  assert.equal(env.emailJobs[0].to, 'owner@sofritostudio.test');
  assert.equal(env.emailJobs[0].data.lead.due_at, iso(hst('2026-12-29T10:00')));
  assert.equal(env.webhooks.length, 0);
});

test('Monday-morning run after a weekend: no escalation before Monday 10:00', async () => {
  // Same applicant; cron runs Sunday night. Must not escalate on a weekend day.
  const env = makeEnv([APPLICANT]);
  await runFoundingSla(env, hst('2026-12-27T23:00'));
  assert.equal(env.emailJobs.length, 0);
});

test('past 2 business days: promise-breached email and webhook', async () => {
  const env = makeEnv([APPLICANT]);
  await runFoundingSla(env, hst('2026-12-29T11:00'));
  assert.equal(env.emailJobs.length, 1);
  assert.equal(env.emailJobs[0].template, 'founding-sla-breach.html');
  assert.match(env.emailJobs[0].subject, /PROMISE BREACHED/);
  assert.equal(env.webhooks.length, 1);
  assert.equal(env.webhooks[0].topic, 'founding.promise_breached');
  assert.equal(env.webhooks[0].payload.id, APPLICANT.id);
});

test('dedup: escalation already recorded is not re-sent', async () => {
  const env = makeEnv([APPLICANT], [`founding-sla-escalate.html|${APPLICANT.id}`]);
  await runFoundingSla(env, hst('2026-12-28T11:00'));
  assert.equal(env.emailJobs.length, 0);
});

test('dedup: breach already recorded is not re-sent on later runs', async () => {
  const env = makeEnv([APPLICANT], [`founding-sla-breach.html|${APPLICANT.id}`]);
  await runFoundingSla(env, hst('2026-12-30T09:00'));
  assert.equal(env.emailJobs.length, 0);
  assert.equal(env.webhooks.length, 0);
});

test('SQL only selects founding applications still at status new', async () => {
  const env = makeEnv([]);
  await runFoundingSla(env, hst('2026-12-29T11:00'));
  const sql = env.statements.find((s) => s.includes("channel = 'founding_application'"));
  assert.ok(sql, 'founding query ran');
  assert.match(sql, /status = 'new'/);
  assert.match(sql, /paid_at IS NULL/);
});

test('unparseable created_at is skipped, not thrown', async () => {
  const env = makeEnv([{ ...APPLICANT, id: 'bad', created_at: 'not-a-date' }]);
  await runFoundingSla(env, hst('2026-12-29T11:00'));
  assert.equal(env.emailJobs.length, 0);
});
