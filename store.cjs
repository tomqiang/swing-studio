const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const PROFILE_NAMES = ['布布', '一二'];
const MAX_VIDEO = 250 * 1024 * 1024;
const text = (v, max = 120) => typeof v === 'string' ? v.trim().slice(0, max) : '';
function captureTime(value){if(value==null||value==='')return null;const time=typeof value==='string'?Date.parse(value):NaN;if(!Number.isFinite(time)||time<Date.UTC(1970,0,2)||time>Date.now()+86400000)throw Error('无效的拍摄时间。');return new Date(time).toISOString();}
class Store {
  constructor(root) {
    this.root = root; this.user = null;
    fs.mkdirSync(path.join(root, 'videos'), { recursive: true });
    this.db = new DatabaseSync(path.join(root, 'studio.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, salt TEXT NOT NULL, hash TEXT NOT NULL, hand TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS videos(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL, created TEXT NOT NULL, angle TEXT NOT NULL, club TEXT NOT NULL, setup TEXT NOT NULL, ext TEXT NOT NULL, bytes INTEGER NOT NULL, duration REAL, notes TEXT NOT NULL DEFAULT '', analysis TEXT);
    `);
    const columns = this.db.prepare('PRAGMA table_info(videos)').all().map(c=>c.name);
    if (!columns.includes('is_reference')) this.db.exec('ALTER TABLE videos ADD COLUMN is_reference INTEGER NOT NULL DEFAULT 0');
    if (!columns.includes('duration')) this.db.exec('ALTER TABLE videos ADD COLUMN duration REAL');
    if (!columns.includes('angle_source')) this.db.exec("ALTER TABLE videos ADD COLUMN angle_source TEXT NOT NULL DEFAULT 'manual'");
    if (!columns.includes('angle_note')) this.db.exec("ALTER TABLE videos ADD COLUMN angle_note TEXT NOT NULL DEFAULT ''");
    if (!columns.includes('captured_at')) this.db.exec('ALTER TABLE videos ADD COLUMN captured_at TEXT');
    if (!columns.includes('captured_source')) this.db.exec("ALTER TABLE videos ADD COLUMN captured_source TEXT NOT NULL DEFAULT 'unknown'");
    for(const [name,type] of [['storage',"TEXT NOT NULL DEFAULT 'videos'"],['source_name','TEXT'],['source_start','REAL'],['source_end','REAL'],['batch_id','TEXT'],['thumbnail','INTEGER NOT NULL DEFAULT 0']])if(!columns.includes(name))this.db.exec(`ALTER TABLE videos ADD COLUMN ${name} ${type}`);
    this.db.exec('CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    // Reuse matching legacy IDs so their video folders and analysis remain intact.
    const insert = this.db.prepare("INSERT OR IGNORE INTO users(id,name,salt,hash,hand) VALUES(?,?, '', '', 'right')");
    for (const name of PROFILE_NAMES) insert.run(randomUUID(), name);
    const last = this.db.prepare("SELECT value FROM preferences WHERE key='active_profile'").get()?.value;
    this.selectProfile(this.profiles().find(p=>p.id===last)?.id || this.profiles()[0].id);
  }
  profiles() { return PROFILE_NAMES.map(name=>this.db.prepare('SELECT id,name,hand FROM users WHERE name=?').get(name)); }
  selectProfile(id) {
    const profile = this.profiles().find(p=>p.id===id);
    if (!profile) throw Error('请选择布布或一二。');
    this.db.prepare("INSERT INTO preferences(key,value) VALUES('active_profile',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(profile.id);
    this.user = profile; return this.user;
  }
  needUser() { if (!this.user) throw Error('请先选择用户。'); return this.user; }
  list() { return this.db.prepare('SELECT * FROM videos WHERE user_id=? ORDER BY captured_at IS NULL,captured_at DESC,source_start ASC,created DESC,id ASC').all(this.needUser().id).map(r => ({ ...r, analysis: r.analysis ? JSON.parse(r.analysis) : null })); }
  get(id) {
    const row = this.db.prepare('SELECT * FROM videos WHERE id=? AND user_id=?').get(String(id), this.needUser().id);
    if (!row) throw Error('找不到这个账号的视频。'); return row;
  }
  file(id) { const r = this.get(id); return path.join(this.root, r.storage==='processed'?'processed':'videos', r.user_id, `${r.id}${r.ext}`); }
  processedFolder(){const dir=path.join(this.root,'processed',this.needUser().id);fs.mkdirSync(dir,{recursive:true});return dir;}
  thumbnailFile(id){const r=this.get(id);if(!r.thumbnail)throw Error('没有缩略图。');return path.join(path.dirname(this.file(id)),`${id}.jpg`);}
  save(source, ext, metadata, storage='videos') {
    if(!['videos','processed'].includes(storage))throw Error('无效的存储位置。');
    const user = this.needUser();
    if (!['.mp4','.mov','.webm','.m4v'].includes(ext)) throw Error('支持 MP4、MOV、WebM、M4V 视频。');
    const size = Buffer.isBuffer(source) ? source.length : fs.statSync(source).size;
    if (!size || size > MAX_VIDEO) throw Error('视频文件须小于 250 MB，建议导入单次挥杆短片。');
    if (!['face','side','dtl','other','unknown'].includes(metadata.angle)) throw Error('无效的拍摄机位。');
    const capturedAt=captureTime(metadata.captured_at);
    const id = randomUUID(), dir = path.join(this.root, storage, user.id);
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, id + ext);
    try {
      if (Buffer.isBuffer(source)) fs.writeFileSync(dest, source); else fs.copyFileSync(source, dest);
      this.db.prepare('INSERT INTO videos(id,user_id,title,created,angle,club,setup,ext,bytes,duration) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id, user.id, text(metadata.title) || '挥杆练习', new Date().toISOString(), metadata.angle, text(metadata.club, 20) || '7号铁', text(metadata.setup, 60) || '默认机位', ext, size, Number.isFinite(metadata.duration) ? metadata.duration : null);
      this.db.prepare('UPDATE videos SET storage=? WHERE id=?').run(storage,id);
      this.db.prepare('UPDATE videos SET angle_source=?,angle_note=? WHERE id=?').run(metadata.angle_source==='auto'?'auto':'manual',text(metadata.angle_note,240),id);
      this.db.prepare('UPDATE videos SET captured_at=?,captured_source=? WHERE id=?').run(capturedAt,capturedAt?(metadata.captured_source==='embedded'?'embedded':'manual'):'unknown',id);
    } catch(e) { fs.rmSync(dest, { force: true }); throw e; }
    return id;
  }
  saveProcessedBatch(clips,metadata,sourceName){
    const ids=[],files=[],batch=randomUUID(),created=new Date().toISOString();this.db.exec('BEGIN IMMEDIATE');
    try{
      for(const [index,clip] of clips.entries()){
        const title=`${text(metadata.title)||text(path.parse(sourceName).name)||'挥杆练习'} · 第 ${index+1} 杆`;
        const view=clip.view?{angle:clip.view.angle,angle_source:clip.view.source,angle_note:clip.view.reason}:{};
        const id=this.save(clip.file,'.mp4',{...metadata,...view,title,duration:clip.duration},'processed');ids.push(id);files.push(this.file(id));
        const thumb=path.join(path.dirname(this.file(id)),`${id}.jpg`);files.push(thumb);fs.copyFileSync(clip.thumbnail,thumb);
        this.db.prepare('UPDATE videos SET source_name=?,source_start=?,source_end=?,batch_id=?,created=?,thumbnail=1 WHERE id=?').run(text(sourceName,255),clip.start,clip.end,batch,created,id);
      }
      this.db.exec('COMMIT');return ids;
    }catch(e){this.db.exec('ROLLBACK');for(const file of files)fs.rmSync(file,{force:true});throw e;}
  }
  update(id, changes) {
    this.get(id);
    if(changes.captured_at!==undefined){const capturedAt=captureTime(changes.captured_at);this.db.prepare('UPDATE videos SET captured_at=?,captured_source=? WHERE id=?').run(capturedAt,capturedAt?'manual':'unknown',id);}
    if (changes.angle !== undefined) {
      if (!['face','side','dtl','other','unknown'].includes(changes.angle)) throw Error('无效的拍摄机位。');
      this.db.prepare('UPDATE videos SET angle=?,angle_source=?,angle_note=? WHERE id=?').run(changes.angle,changes.angle_source==='auto'?'auto':'manual',text(changes.angle_note,240),id);
    }
    if (typeof changes.is_reference === 'boolean') this.db.prepare('UPDATE videos SET is_reference=? WHERE id=?').run(changes.is_reference ? 1 : 0, id);
    if (changes.notes !== undefined) this.db.prepare('UPDATE videos SET notes=? WHERE id=?').run(text(changes.notes, 2000), id);
    if (changes.analysis !== undefined) {
      const json = JSON.stringify(changes.analysis);
      if (json.length > 12 * 1024 * 1024) throw Error('分析数据过大。');
      this.db.prepare('UPDATE videos SET analysis=? WHERE id=?').run(json, id);
    }
  }
  delete(id) { const file = this.file(id);fs.rmSync(path.join(path.dirname(file),`${id}.jpg`),{force:true});fs.rmSync(file, { force: true }); this.db.prepare('DELETE FROM videos WHERE id=?').run(id); }
  close() { this.db.close(); }
}
module.exports = { Store, MAX_VIDEO };
