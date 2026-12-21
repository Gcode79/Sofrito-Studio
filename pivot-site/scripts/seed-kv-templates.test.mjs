import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createMockKVClient,
  seedTemplates,
  backupKV,
  rollbackKV,
  verifySeeded,
  validateTemplateContent,
  validateFilename,
  createKVClient,
} from './seed-kv-templates.mjs';

// ------------------------------------------------------------
// Mock KV client tests
// ------------------------------------------------------------
describe('createMockKVClient', () => {
  it('get returns null for missing key', async () => {
    const kv = createMockKVClient();
    const val = await kv.get('templates/emails/missing.html');
    assert.strictEqual(val, null);
  });

  it('put then get round-trips', async () => {
    const kv = createMockKVClient();
    await kv.put('templates/emails/test.html', '<html></html>');
    const val = await kv.get('templates/emails/test.html');
    assert.strictEqual(val, '<html></html>');
  });

  it('list returns all keys', async () => {
    const kv = createMockKVClient();
    await kv.put('templates/emails/a.html', 'a');
    await kv.put('templates/emails/b.html', 'b');
    const list = await kv.list();
    const names = (list.keys || []).map((k) => k.name).sort();
    assert.deepStrictEqual(names, ['templates/emails/a.html', 'templates/emails/b.html']);
  });

  it('__reset clears store', async () => {
    const kv = createMockKVClient();
    await kv.put('templates/emails/x.html', 'x');
    kv.__reset();
    const val = await kv.get('templates/emails/x.html');
    assert.strictEqual(val, null);
  });
});

// ------------------------------------------------------------
// validateFilename
// ------------------------------------------------------------
describe('validateFilename', () => {
  it('accepts .html files', () => {
    assert.strictEqual(validateFilename('receipt.html'), true);
  });
  it('rejects non-html', () => {
    assert.strictEqual(validateFilename('readme.txt'), false);
  });
  it('rejects path traversal', () => {
    assert.strictEqual(validateFilename('../../etc/passwd.html'), false);
  });
  it('rejects absolute paths', () => {
    assert.strictEqual(validateFilename('/etc/passwd.html'), false);
  });
});

// ------------------------------------------------------------
// validateTemplateContent
// ------------------------------------------------------------
describe('validateTemplateContent', () => {
  it('accepts valid receipt template', () => {
    const problems = validateTemplateContent('receipt.html', '<html><body>{{amount}} {{lead}} This is a valid receipt template body with enough content to pass the minimum length requirement.</body></html>');
    assert.deepStrictEqual(problems, []);
  });
  it('rejects empty body', () => {
    const problems = validateTemplateContent('receipt.html', '');
    assert.ok(problems.length > 0);
  });
  it('rejects missing required placeholder', () => {
    const problems = validateTemplateContent('receipt.html', '<html><body>no placeholders</body></html>');
    assert.ok(problems.some((p) => p.includes('missing required placeholder')));
  });
  it('rejects non-HTML body', () => {
    const problems = validateTemplateContent('receipt.html', 'just plain text without html tags');
    assert.ok(problems.some((p) => p.includes('HTML')));
  });
  it('accepts template without required rules', () => {
    const problems = validateTemplateContent('unknown-template.html', '<html><body>This is an unknown template with enough content to pass the minimum body length requirement for validation.</body></html>');
    assert.deepStrictEqual(problems, []);
  });
});

// ------------------------------------------------------------
// seedTemplates — missing templates
// ------------------------------------------------------------
describe('seedTemplates (mock KV)', () => {
  it('seeds missing templates, skips existing without overwrite', async () => {
    const kv = createMockKVClient();
    await kv.put('templates/emails/receipt.html', '<html>existing</html>');

    const { stats, results } = await seedTemplates({ kv, overwrite: false, dryRun: false, validate: false });

    assert.ok(stats.seeded > 0);
    assert.ok(stats.skipped > 0);
    assert.ok(results.skipped.some((s) => s.filename === 'receipt.html'));
    assert.ok(results.seeded.some((s) => s.filename !== 'receipt.html'));
    const receiptSeed = results.seeded.find((s) => s.filename === 'receipt.html');
    assert.strictEqual(receiptSeed, undefined);
  });

  it('overwrites existing templates when overwrite=true', async () => {
    const kv = createMockKVClient();
    await kv.put('templates/emails/receipt.html', '<html>old</html>');

    const { stats } = await seedTemplates({ kv, overwrite: true, dryRun: false, validate: false });

    assert.ok(stats.seeded > 0);
    const val = await kv.get('templates/emails/receipt.html');
    assert.notStrictEqual(val, '<html>old</html>');
    assert.strictEqual(stats.skipped, 0);
  });

  it('dry-run reports what would be seeded without writing', async () => {
    const kv = createMockKVClient();
    const { stats } = await seedTemplates({ kv, overwrite: false, dryRun: true, validate: false });
    assert.strictEqual(stats.seeded, stats.total);
    assert.strictEqual(stats.skipped, 0);
    const val = await kv.get('templates/emails/receipt.html');
    assert.strictEqual(val, null);
  });

  it('repeat execution is idempotent (no duplicates)', async () => {
    const kv = createMockKVClient();
    const first = await seedTemplates({ kv, overwrite: false, dryRun: false, validate: false });
    const second = await seedTemplates({ kv, overwrite: false, dryRun: false, validate: false });
    assert.strictEqual(second.stats.seeded, 0);
    assert.strictEqual(second.stats.skipped, first.stats.total);
  });
});

// ------------------------------------------------------------
// backupKV / rollbackKV
// ------------------------------------------------------------
describe('backupKV / rollbackKV', () => {
  it('backs up existing keys and restores them', async () => {
    const kv = createMockKVClient();
    await kv.put('templates/emails/receipt.html', '<html>original</html>');
    await kv.put('templates/emails/welcome-1.html', '<html>welcome</html>');

    const backup = await backupKV(kv);
    assert.strictEqual(backup['templates/emails/receipt.html'], '<html>original</html>');
    assert.strictEqual(backup['templates/emails/welcome-1.html'], '<html>welcome</html>');

    await kv.put('templates/emails/receipt.html', '<html>changed</html>');
    const rb = await rollbackKV(kv, backup);
    assert.strictEqual(rb.restored, 2);
    assert.strictEqual(await kv.get('templates/emails/receipt.html'), '<html>original</html>');
  });
});

// ------------------------------------------------------------
// verifySeeded
// ------------------------------------------------------------
describe('verifySeeded', () => {
  it('verifies seeded keys', async () => {
    const kv = createMockKVClient();
    await kv.put('templates/emails/receipt.html', '<html>receipt</html>');
    const result = await verifySeeded(kv, ['receipt.html', 'missing.html']);
    assert.strictEqual(result.verified, 1);
    assert.strictEqual(result.missing, 1);
  });
});

// ------------------------------------------------------------
// createKVClient with dryRun
// ------------------------------------------------------------
describe('createKVClient dryRun', () => {
  it('dryRun get returns null, put returns dryRun flag', async () => {
    const kv = createKVClient({ get: async () => 'real', put: async () => 'real', list: async () => ({ keys: [] }), dryRun: true });
    assert.strictEqual(await kv.get('x'), null);
    const putResult = await kv.put('x', 'y');
    assert.strictEqual(putResult.dryRun, true);
    assert.deepStrictEqual(await kv.list(), { keys: [] });
  });
});

// ------------------------------------------------------------
// Partial failure recovery
// ------------------------------------------------------------
describe('partial failure recovery', () => {
  it('continues seeding after a put failure', async () => {
    const kv = createMockKVClient();
    const originalPut = kv.put.bind(kv);
    kv.put = async (key, value) => {
      if (key === 'templates/emails/receipt.html') throw new Error('simulated put failure');
      return originalPut(key, value);
    };

    const { stats, results } = await seedTemplates({ kv, overwrite: false, dryRun: false, validate: false });
    assert.ok(stats.failed > 0);
    assert.ok(results.failed.some((f) => f.filename === 'receipt.html'));
    assert.ok(stats.seeded > 0);
  });
});

// ------------------------------------------------------------
// Namespace validation
// ------------------------------------------------------------
describe('namespace validation', () => {
  it('throws on invalid namespace', async () => {
    const kv = createMockKVClient();
    kv.namespaceId = 'ab';
    await assert.rejects(() => seedTemplates({ kv, overwrite: false, dryRun: false, validate: false }));
  });
});
