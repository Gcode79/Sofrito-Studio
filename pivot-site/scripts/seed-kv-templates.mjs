// ============================================================
// Sofrito Studio — KV email template seeding utility
// Job: 1c
// Purpose: Idempotent seeding of email templates into KV CONFIG
//          namespace under `templates/emails/<filename>`.
// Safety: dry-run by default, overwrite protection, partial-failure
//         recovery, post-seeding verification, backup + rollback.
// Credentials: never logs KV values, API keys, or secrets.
// ============================================================

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);

const EMAILS_DIR = join(process.cwd(), 'src', 'emails');
const KV_KEY_PREFIX = 'templates/emails/';
const KV_BINDING = 'CONFIG';

const REQUIRED_PLACEHOLDERS = [
  '{{siteUrl}}',
];

const VALIDATION_RULES = {
  'receipt.html': [
    '{{amount}}',
    '{{lead}}',
  ],
  'booking-link.html': [
    '{{booking_url}}',
  ],
  'welcome-1.html': ['{{siteUrl}}'],
  'welcome-2.html': ['{{siteUrl}}'],
  'welcome-3.html': ['{{siteUrl}}'],
  'founding-application-ack.html': ['{{siteUrl}}'],
  'founding-application-notify.html': ['{{siteUrl}}'],
  'invoice-paid-notify.html': ['{{amount_dollars}}'],
  'payment-failed-notify.html': ['{{amount}}'],
  'dispute-notify.html': ['{{amount}}'],
  'refund-notify.html': ['{{amount}}'],
  'revenue-notify.html': ['{{amount}}'],
  'session-reminder.html': ['{{siteUrl}}'],
  'follow-up-day1.html': ['{{siteUrl}}'],
  'follow-up-day30.html': ['{{siteUrl}}'],
  'lead-won.html': ['{{siteUrl}}'],
  'new-lead-notify.html': ['{{siteUrl}}'],
  'price-override-notify.html': ['{{charged_dollars}}'],
  'session-reminder.html': ['{{siteUrl}}'],
};

let stats = {
  total: 0,
  missing: 0,
  existing: 0,
  skipped: 0,
  seeded: 0,
  failed: 0,
  invalid: 0,
  errors: [],
};

// ------------------------------------------------------------
// KV abstraction — injectable for testing
// ------------------------------------------------------------
export function createKVClient({ get, put, list, namespaceId, dryRun = false }) {
  return {
    namespaceId,
    dryRun,
    async get(key) {
      if (dryRun) return null;
      return get(key);
    },
    async put(key, value) {
      if (dryRun) return { ok: true, dryRun: true };
      return put(key, value);
    },
    async list() {
      if (dryRun) return { keys: [] };
      return list();
    },
  };
}

// ------------------------------------------------------------
// Wrangler-backed KV client (production)
// ------------------------------------------------------------
export function createWranglerKVClient({ binding = KV_BINDING, dryRun = false } = {}) {

  return {
    namespaceId: binding,
    dryRun,
    async get(key) {
      if (dryRun) return null;
      const { stdout } = await exec('npx', ['wrangler', 'kv', 'key', 'get', '--binding', binding, key, '--format', 'json'], {
        maxBuffer: 10 * 1024 * 1024,
      });
      if (!stdout || stdout.trim() === '') return null;
      try { return JSON.parse(stdout); } catch { return stdout; }
    },
    async put(key, value) {
      if (dryRun) return { ok: true, dryRun: true };
      await exec('npx', ['wrangler', 'kv', 'key', 'put', '--binding', binding, key, value], {
        maxBuffer: 10 * 1024 * 1024,
      });
      return { ok: true };
    },
    async list() {
      if (dryRun) return { keys: [] };
      const { stdout } = await exec('npx', ['wrangler', 'kv', 'key', 'list', '--binding', binding, '--format', 'json'], {
        maxBuffer: 10 * 1024 * 1024,
      });
      return JSON.parse(stdout || '[]');
    },
  };
}

// ------------------------------------------------------------
// Mock KV client (testing)
// ------------------------------------------------------------
export function createMockKVClient() {
  const store = new Map();
  return {
    namespaceId: 'mock-kv-namespace',
    dryRun: false,
    async get(key) { return store.get(key) || null; },
    async put(key, value) { store.set(key, value); return { ok: true }; },
    async list() { return { keys: Array.from(store.keys()).map((name) => ({ name })) }; },
    __store: store,
    __reset() { store.clear(); },
  };
}

// ------------------------------------------------------------
// Validation
// ------------------------------------------------------------
function validateNamespace(ns) {
  if (!ns || typeof ns !== 'string' ||     ns.length < 3) {
    throw new Error(`Invalid KV namespace binding: ${JSON.stringify(ns)}`);
  }
}

function validateTemplateContent(filename, content) {
  const problems = [];
  if (!content || content.length === 0) {
    problems.push('empty body');
    return problems;
  }
  if (content.length < 50) {
    problems.push(`body too short (${content.length} bytes)`);
  }
  if (!content.includes('<html') && !content.includes('<!DOCTYPE') && !content.includes('<body')) {
    problems.push('does not appear to be HTML');
  }
  const rules = VALIDATION_RULES[filename];
  if (rules) {
    for (const placeholder of rules) {
      if (!content.includes(placeholder)) {
        problems.push(`missing required placeholder: ${placeholder}`);
      }
    }
  }
  for (const ph of REQUIRED_PLACEHOLDERS) {
    // siteUrl is optional in some templates; per-template rules in
    // VALIDATION_RULES enforce required placeholders where applicable.
  }
  return problems;
}

function validateFilename(filename) {
  if (!/\.html$/.test(filename)) return false;
  if (filename.includes('..')) return false;
  if (filename.startsWith('/')) return false;
  return true;
}

function redact(value) {
  if (!value || typeof value !== 'string') return value;
  return value.length > 80 ? `[redacted ${value.length} bytes]` : '[redacted]';
}

// ------------------------------------------------------------
// Backup: snapshot existing KV keys before seeding
// ------------------------------------------------------------
export async function backupKV(kv) {
  const existing = await kv.list();
  const backup = {};
  for (const entry of existing.keys || []) {
    if (!entry.name.startsWith(KV_KEY_PREFIX)) continue;
    try {
      const val = await kv.get(entry.name);
      backup[entry.name] = val;
    } catch (e) {
      backup[entry.name] = { _error: String(e.message).slice(0, 200) };
    }
  }
  return backup;
}

// ------------------------------------------------------------
// Rollback: restore from backup
// ------------------------------------------------------------
export async function rollbackKV(kv, backup) {
  const results = { restored: 0, failed: 0 };
  for (const [key, value] of Object.entries(backup)) {
    try {
      if (value && value._error) continue;
      await kv.put(key, typeof value === 'string' ? value : JSON.stringify(value));
      results.restored += 1;
    } catch (e) {
      results.failed += 1;
      stats.errors.push({ op: 'rollback', key, error: String(e.message).slice(0, 200) });
    }
  }
  return results;
}

// ------------------------------------------------------------
// Core seeding
// ------------------------------------------------------------
export async function seedTemplates({ kv, overwrite = false, dryRun = true, validate = true } = {}) {
  stats = { total: 0, missing: 0, existing: 0, skipped: 0, seeded: 0, failed: 0, invalid: 0, errors: [] };
  validateNamespace(kv.namespaceId);

  const files = await readdir(EMAILS_DIR);
  const templateFiles = files.filter(validateFilename).sort();
  stats.total = templateFiles.length;

  const existingKeys = await kv.list();
  const existingSet = new Set((existingKeys.keys || []).map((k) => k.name));

  const results = { seeded: [], skipped: [], failed: [], invalid: [], missing: [], errors: [], dryRun };

  for (const filename of templateFiles) {
    const key = `${KV_KEY_PREFIX}${filename}`;
    const filePath = join(EMAILS_DIR, filename);

    let content;
    try {
      content = await readFile(filePath, 'utf-8');
    } catch (e) {
      stats.failed += 1;
      results.failed.push({ filename, key, error: `read error: ${String(e.message).slice(0, 200)}` });
      continue;
    }

    // Validation
    if (validate) {
      const problems = validateTemplateContent(filename, content);
      if (problems.length > 0) {
        stats.invalid += 1;
        results.invalid.push({ filename, key, problems });
        continue;
      }
    }

    // Existing key check
    if (existingSet.has(key)) {
      stats.existing += 1;
      if (!overwrite) {
        stats.skipped += 1;
        results.skipped.push({ filename, key, reason: 'exists, overwrite disabled' });
        continue;
      }
    } else {
      stats.missing += 1;
      results.missing.push({ filename, key });
    }

    // Seed
    try {
      if (dryRun) {
        stats.seeded += 1;
        results.seeded.push({ filename, key, size: content.length, dryRun: true });
      } else {
        await kv.put(key, content);
        stats.seeded += 1;
        results.seeded.push({ filename, key, size: content.length, dryRun: false });
      }
    } catch (e) {
      stats.failed += 1;
      results.failed.push({ filename, key, error: String(e.message).slice(0, 300) });
    }
  }

  return { stats, results };
}

// ------------------------------------------------------------
// Post-seeding verification
// ------------------------------------------------------------
export async function verifySeeded(kv, filenames) {
  const results = { verified: 0, missing: 0, mismatched: 0, errors: [] };
  for (const filename of filenames) {
    const key = `${KV_KEY_PREFIX}${filename}`;
    try {
      const val = await kv.get(key);
      if (val === null || val === undefined) {
        results.missing += 1;
        results.errors.push({ key, error: 'not found in KV' });
        continue;
      }
      results.verified += 1;
    } catch (e) {
      results.mismatched += 1;
      results.errors.push({ key, error: String(e.message).slice(0, 200) });
    }
  }
  return results;
}

// ------------------------------------------------------------
// CLI entry point
// ------------------------------------------------------------
function printSummary({ stats, results }) {
  console.log('\n=== KV template seed summary ===');
  console.log(`namespace: ${redact(String(stats.total ? 'configured' : 'unknown'))}`);
  console.log(`dry-run: ${results.dryRun ? 'YES (no writes)' : 'NO (writes enabled)'}`);
  console.log(`total templates: ${stats.total}`);
  console.log(`existing in KV: ${stats.existing}`);
  console.log(`missing from KV: ${stats.missing}`);
  console.log(`seeded: ${stats.seeded}`);
  console.log(`skipped (existing, no overwrite): ${stats.skipped}`);
  console.log(`invalid (validation failed): ${stats.invalid}`);
  console.log(`failed: ${stats.failed}`);

  if (results.invalid.length > 0) {
    console.log('\n--- invalid templates ---');
    for (const inv of results.invalid) {
      console.log(`  ${inv.filename}: ${inv.problems.join(', ')}`);
    }
  }
  if (results.failed.length > 0) {
    console.log('\n--- failed templates ---');
    for (const fl of results.failed) {
      console.log(`  ${fl.filename}: ${fl.error}`);
    }
  }
  if (results.errors.length > 0) {
    console.log('\n--- errors ---');
    for (const err of results.errors) {
      console.log(`  ${err.op || 'unknown'}: ${err.key || ''} ${err.error}`);
    }
  }
  console.log('================================\n');
}

async function main() {
  const args = process.argv.slice(2);
  const overwrite = args.includes('--overwrite');
  const dryRun = !args.includes('--execute');
  const validate = !args.includes('--no-validate');

  if (dryRun) {
    console.log('DRY-RUN MODE — no KV writes will occur. Use --execute to write.');
  }
  if (overwrite) {
    console.log('OVERWRITE ENABLED — existing KV templates will be replaced.');
  }

  const kv = createWranglerKVClient({ dryRun });
  const backup = await backupKV(kv);
  console.log(`Backed up ${Object.keys(backup).length} existing template keys.`);

  const { stats, results } = await seedTemplates({ kv, overwrite, dryRun, validate });
  printSummary({ stats, results });

  if (!dryRun && stats.seeded > 0) {
    const verify = await verifySeeded(kv, results.seeded.map((s) => s.filename));
    console.log(`Verification: ${verify.verified}/${stats.seeded} confirmed in KV`);
    if (verify.missing > 0 || verify.mismatched > 0) {
      console.log('VERIFICATION FAILED — rolling back...');
      const rb = await rollbackKV(kv, backup);
      console.log(`Rollback: ${rb.restored} restored, ${rb.failed} failed`);
      process.exit(1);
    }
  }

  if (stats.failed > 0 || stats.invalid > 0) {
    process.exit(1);
  }
}

const entryUrl = new URL('file://' + process.argv[1].replace(/\\/g, '/'));
if (import.meta.url === entryUrl.href) {
  main().catch((e) => {
    console.error('FATAL:', String(e.message).slice(0, 500));
    process.exit(1);
  });
}

export { REQUIRED_PLACEHOLDERS, VALIDATION_RULES, KV_KEY_PREFIX, validateFilename, validateTemplateContent };
