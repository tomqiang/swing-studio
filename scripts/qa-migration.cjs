// Run only against a disposable copy, never the user's live database.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { Store } = require('../store.cjs');
const { PendingImports } = require('../pending-imports.cjs');
const source = process.argv[2];
if (!source) throw Error('Usage: node scripts/qa-migration.cjs <backup-directory>');
const target = fs.mkdtempSync(path.join(path.resolve(__dirname, '..'), '.test-data-migration-'));
fs.cpSync(source, target, { recursive: true });
const dbPath = path.join(target, 'studio.sqlite');
let db = new DatabaseSync(dbPath, { readOnly: true });
const before = Object.fromEntries(['users', 'videos'].map(t => [t, db.prepare(`SELECT * FROM ${t} ORDER BY id`).all()]));
db.close();
const store = new Store(target); new PendingImports(store);
for (const table of ['users', 'videos']) {
  const after = store.db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
  assert.equal(after.length, before[table].length);
  before[table].forEach((row, i) => { for (const key of Object.keys(row)) assert.deepEqual(after[i][key], row[key], `${table}.${key}`); });
}
const tables = ['detection_reports','shot_outcomes','practice_sessions','focus_stage_states','focus_attempts','stage_observations'];
for (const table of tables) assert.equal(store.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM videos WHERE source_fps IS NOT NULL').get().n, 0);
assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
assert.equal(store.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
store.close();
console.log(JSON.stringify({status:'PASS',users:before.users.length,videos:before.videos.length,analyses:before.videos.filter(v=>v.analysis).length,newTablesEmpty:tables,copy:target}));
