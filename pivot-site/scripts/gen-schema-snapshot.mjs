// ============================================================
// Sofrito Studio — regenerate schema.sql from migrations/
//
// migrations/ is the source of truth for the D1 database.
// schema.sql is a GENERATED snapshot of the final schema state
// (tables, indexes, views) after every migration is applied in
// order — useful for review and for bootstrapping test databases
// that want the whole shape at once. Never hand-edit schema.sql;
// regenerate it after adding a migration:
//
//   node scripts/gen-schema-snapshot.mjs
//
// Requires Node >= 22.5 (node:sqlite).
// ============================================================
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const db = new DatabaseSync(':memory:');
const dir = new URL('../migrations/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
for (const file of files) db.exec(readFileSync(new URL(file, dir), 'utf8'));

const rows = db
  .prepare(
    `SELECT type, name, sql FROM sqlite_master
     WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
     ORDER BY rowid`
  )
  .all();

const sections = { table: [], index: [], view: [], trigger: [] };
for (const row of rows) (sections[row.type] ||= []).push(row.sql);

const header = `-- ============================================================
-- Sofrito Studio — D1 schema snapshot (GENERATED FILE — do not edit)
--
-- Source of truth: migrations/ applied in order. This file mirrors
-- the final state after ${files.length} migrations (${files[0]} … ${files.at(-1)}).
-- Regenerate after any migration change:
--   node scripts/gen-schema-snapshot.mjs
-- ============================================================
`;

let out = header;
for (const kind of ['table', 'view', 'index', 'trigger']) {
  if (!sections[kind]?.length) continue;
  out += `\n-- ---- ${kind}s --------------------------------------------------\n\n`;
  out += sections[kind].map((sql) => sql.replace(/\s*;\s*$/, '') + ';').join('\n\n') + '\n';
}

writeFileSync(new URL('../schema.sql', import.meta.url), out);
console.log(`schema.sql regenerated: ${rows.length} objects from ${files.length} migrations`);
