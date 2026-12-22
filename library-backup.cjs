const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
// Daily snapshots of studio.sqlite: profiles, analyses, notes, results. Video
// files are not copied. VACUUM INTO reads through SQLite, so committed WAL
// pages are included; copying the .sqlite file alone would miss them.
const KEEP = 7;
const NAME = /^studio-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.sqlite$/;
const folder = root => path.join(root, 'backups');
const pad = n => String(n).padStart(2, '0');
const day = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function listBackups(root) {
  let names = []; try { names = fs.readdirSync(folder(root)); } catch { /* no backup yet */ }
  return names.filter(n => NAME.test(n)).sort().reverse().map(name => ({ name, file: path.join(folder(root), name) }));
}
function healthy(db) { try { return db.prepare('PRAGMA quick_check(1)').get()?.quick_check === 'ok'; } catch { return false; } }
// Run before Store opens (and migrates) the library. Returns
//   { state: 'none' | 'current' | 'created' | 'failed' | 'damaged', latest, error? }
// A damaged library is never backed up and never causes an older copy to be
// removed: old copies go only after a new, verified one is in place.
function backupLibrary(root, { now = new Date(), keep = KEEP } = {}) {
  const source = path.join(root, 'studio.sqlite');
  const done = (state, error) => ({ state, latest: listBackups(root)[0] || null, ...(error ? { error } : {}) });
  if (!fs.existsSync(source)) return done('none');
  let db, partial;
  try {
    try { db = new DatabaseSync(source); } catch (e) { return done('damaged', e.message); }
    if (!healthy(db)) return done('damaged', '资料库完整性检查未通过。');
    if (listBackups(root)[0]?.name.startsWith(`studio-${day(now)}T`)) return done('current');
    fs.mkdirSync(folder(root), { recursive: true });
    const name = `studio-${day(now)}T${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}.sqlite`;
    partial = path.join(folder(root), name + '.partial'); fs.rmSync(partial, { force: true });
    db.prepare('VACUUM INTO ?').run(partial);
    const copy = new DatabaseSync(partial, { readOnly: true }); let ok; try { ok = healthy(copy); } finally { copy.close(); }
    if (!ok) throw Error('备份校验未通过。');
    fs.renameSync(partial, path.join(folder(root), name));
    for (const old of listBackups(root).slice(keep)) fs.rmSync(old.file, { force: true });
    return done('created');
  } catch (e) { if (partial) try { fs.rmSync(partial, { force: true }); } catch { /* retried next launch */ } return done('failed', e.message); }
  finally { try { db?.close(); } catch { /* already unusable */ } }
}
module.exports = { backupLibrary, listBackups, backupsFolder: folder, KEEP };
