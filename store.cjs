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
    for(const [name,type] of [['storage',"TEXT NOT NULL DEFAULT 'videos'"],['source_name','TEXT'],['source_start','REAL'],['source_end','REAL'],['batch_id','TEXT'],['thumbnail','INTEGER NOT NULL DEFAULT 0'],['source_fps','REAL']])if(!columns.includes(name))this.db.exec(`ALTER TABLE videos ADD COLUMN ${name} ${type}`);
    this.db.exec('CREATE TABLE IF NOT EXISTS preferences(key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    this.db.exec(`CREATE TABLE IF NOT EXISTS sources(
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),relative_path TEXT NOT NULL,
      sha256 TEXT NOT NULL,bytes INTEGER NOT NULL,name TEXT NOT NULL,created_at TEXT NOT NULL,
      UNIQUE(user_id,sha256))`);
    if (!columns.includes('source_id')) this.db.exec('ALTER TABLE videos ADD COLUMN source_id TEXT REFERENCES sources(id)');
    // Task 1: immutable detection evidence. One row per import candidate;
    // raw detected_* fields are never overwritten by later user corrections,
    // which live only in final_* / correction_json.
    this.db.exec(`CREATE TABLE IF NOT EXISTS detection_reports(
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      video_id TEXT REFERENCES videos(id), pending_import_id TEXT,
      status TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'auto', candidate_index INTEGER NOT NULL,
      source_name TEXT, algorithm_version TEXT, model TEXT, sampling_fps REAL, aspect REAL,
      config_json TEXT, detected_start REAL, detected_end REAL, before_at REAL, top_at REAL, impact_proxy_at REAL,
      quality REAL, wrist INTEGER, start_reason TEXT, end_reason TEXT,
      final_start REAL, final_end REAL, correction_json TEXT, created_at TEXT NOT NULL)`);
    // Task 3: structured shot outcomes, one row per saved swing. Kept out of
    // videos.notes / videos.analysis so action metrics and real results stay
    // separate, linkable records. carry_source records how trustworthy a
    // carry number is; only measured sources may enter carry statistics.
    this.db.exec(`CREATE TABLE IF NOT EXISTS shot_outcomes(
      video_id TEXT PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      direction TEXT NOT NULL DEFAULT 'unknown', contact TEXT NOT NULL DEFAULT 'unknown',
      carry_yards REAL, carry_source TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
    // Task 4: focus stage (Stage 1). practice_sessions are explicit,
    // user-created practice groupings — never inferred from batch_id, date
    // or import order. focus_attempts are append-only manual-confirmation
    // records; a correction is a new attempt superseding the old one.
    // focus_stage_states holds one current state per user per stage, and a
    // cleared stage is never re-locked (regression is a flag, not a state).
    this.db.exec(`CREATE TABLE IF NOT EXISTS practice_sessions(
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      started_at TEXT NOT NULL, ended_at TEXT, status TEXT NOT NULL DEFAULT 'open');
      CREATE TABLE IF NOT EXISTS focus_stage_states(
      user_id TEXT NOT NULL REFERENCES users(id), stage_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', rule_version TEXT,
      consecutive_passed_sessions INTEGER NOT NULL DEFAULT 0,
      regression_flag INTEGER NOT NULL DEFAULT 0, last_session_id TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY(user_id, stage_id));
      CREATE TABLE IF NOT EXISTS focus_attempts(
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      stage_id TEXT NOT NULL, rule_version TEXT,
      session_id TEXT REFERENCES practice_sessions(id),
      video_id TEXT REFERENCES videos(id),
      verdict TEXT NOT NULL, reason_code TEXT NOT NULL,
      keyframe_time REAL, keyframe_method TEXT,
      check_performed TEXT, position_result TEXT,
      source TEXT NOT NULL DEFAULT 'manual_confirm',
      supersedes_attempt_id TEXT, created_at TEXT NOT NULL)`);
    // Segment 2: observation-stage measurements (Stage 2-4). Append-only
    // records of what was measured on one swing, kept reproducible: values,
    // the method that produced them, the markers + analysis version they
    // were computed from, and the camera angle at measurement time. These
    // stages are observation-only — the table has no verdict column at all,
    // and saveStageObservation rejects any payload carrying one.
    this.db.exec(`CREATE TABLE IF NOT EXISTS stage_observations(
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      stage_id TEXT NOT NULL, method TEXT NOT NULL,
      video_id TEXT REFERENCES videos(id),
      status TEXT NOT NULL, reason_code TEXT,
      values_json TEXT, details_json TEXT, markers_json TEXT,
      analysis_version TEXT, angle TEXT,
      created_at TEXT NOT NULL)`);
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
      // Source stream frame rate from the importer probe (Task 2 time
      // baseline). Null when the probe could not parse one; never guessed.
      if (Number.isFinite(metadata.source_fps)) this.db.prepare('UPDATE videos SET source_fps=? WHERE id=?').run(metadata.source_fps,id);
    } catch(e) { fs.rmSync(dest, { force: true }); throw e; }
    return id;
  }
  retainOriginal() { return this.db.prepare('SELECT value FROM preferences WHERE key=?').get('retain_original:'+this.needUser().id)?.value==='true'; }
  setRetainOriginal(value) {
    if(typeof value!=='boolean')throw Error('原片保留设置无效。');
    this.db.prepare('INSERT INTO preferences(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('retain_original:'+this.needUser().id,String(value));
    return value;
  }
  source(id) {
    const row=this.db.prepare('SELECT * FROM sources WHERE id=? AND user_id=?').get(String(id),this.needUser().id);
    if(!row)throw Error('找不到当前用户的原片。'); return row;
  }
  sourceForVideo(id) { const v=this.get(id);return v.source_id?this.source(v.source_id):null; }
  sourceFile(id) {
    const row=this.source(id),base=path.resolve(this.root,'sources',this.needUser().id),file=path.resolve(this.root,row.relative_path);
    const relative=path.relative(base,file);
    if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('原片路径无效。');
    if(!fs.existsSync(file))throw Error('保留的原片已移动或丢失。'); return file;
  }
  sourcesFolder(){const dir=path.join(this.root,'sources',this.needUser().id);fs.mkdirSync(dir,{recursive:true});return dir;}
  sourceReports(id){this.source(id);return this.db.prepare('SELECT d.* FROM detection_reports d JOIN videos v ON v.id=d.video_id WHERE v.source_id=? AND d.user_id=? ORDER BY d.created_at,d.rowid').all(id,this.needUser().id).map(r=>this.detectionReportRow(r));}
  saveProcessedBatch(clips,metadata,sourceName,retainedSource=null){
    const ids=[],files=[],batch=randomUUID(),created=new Date().toISOString();this.db.exec('BEGIN IMMEDIATE');
    try{
      if(retainedSource){
        const s=retainedSource;
        if(s.user_id!==this.needUser().id||!/^[a-f0-9]{64}$/.test(s.sha256))throw Error('原片归属或校验值无效。');
        this.db.prepare('INSERT OR IGNORE INTO sources(id,user_id,relative_path,sha256,bytes,name,created_at) VALUES(?,?,?,?,?,?,?)').run(s.id,s.user_id,s.relative_path,s.sha256,s.bytes,s.name,s.created_at);
      }
      for(const [index,clip] of clips.entries()){
        const title=`${text(metadata.title)||text(path.parse(sourceName).name)||'挥杆练习'} · 第 ${index+1} 杆`;
        const view=clip.view?{angle:clip.view.angle,angle_source:clip.view.source,angle_note:clip.view.reason}:{};
        const id=this.save(clip.file,'.mp4',{...metadata,...view,title,duration:clip.duration},'processed');ids.push(id);files.push(this.file(id));
        const thumb=path.join(path.dirname(this.file(id)),`${id}.jpg`);files.push(thumb);fs.copyFileSync(clip.thumbnail,thumb);
        this.db.prepare('UPDATE videos SET source_name=?,source_start=?,source_end=?,batch_id=?,created=?,thumbnail=1 WHERE id=?').run(text(sourceName,255),clip.start,clip.end,batch,created,id);
        if(retainedSource)this.db.prepare('UPDATE videos SET source_id=? WHERE id=?').run(retainedSource.id,id);
        // Detection evidence is written in the same transaction as the
        // processed video: a failed clip leaves neither a video nor a report.
        if(clip.report)this.insertDetectionReport(clip.report,{videoId:id,sourceName});
      }
      this.db.exec('COMMIT');return ids;
    }catch(e){this.db.exec('ROLLBACK');for(const file of files)fs.rmSync(file,{force:true});throw e;}
  }
  // --- Detection reports (Task 1) -------------------------------------------
  // Normalize + validate one report before it is written. Raw detection
  // fields are stored exactly as reported; nothing here invents values for
  // missing evidence (absent fields stay NULL).
  normalizeDetectionReport(report) {
    if (!report || typeof report !== 'object') throw Error('缺少检测报告。');
    const num = v => v === null || v === undefined ? null : (Number.isFinite(+v) ? +v : (() => { throw Error('检测报告数值无效。'); })());
    const status = report.status || 'saved';
    if (!['saved', 'deferred', 'discarded', 'manual'].includes(status)) throw Error('无效的检测报告状态。');
    const source = report.source === 'manual' ? 'manual' : 'auto';
    if (!Number.isInteger(report.candidateIndex) || report.candidateIndex < 0) throw Error('检测报告缺少候选序号。');
    const startReason = report.startReason ?? null, endReason = report.endReason ?? null;
    if (startReason !== null && !['detected', 'clipped'].includes(startReason)) throw Error('无效的检测起点原因。');
    if (endReason !== null && !['settled', 'lowering', 'review', 'manual'].includes(endReason)) throw Error('无效的检测终点原因。');
    const quality = num(report.quality); if (quality !== null && (quality < 0 || quality > 1)) throw Error('检测报告质量值超出范围。');
    const wrist = report.wrist === null || report.wrist === undefined ? null : report.wrist;
    if (wrist !== null && ![15, 16].includes(wrist)) throw Error('无效的检测手腕。');
    const corrections = report.corrections === undefined ? [] : report.corrections;
    if (!Array.isArray(corrections)) throw Error('检测报告修正记录无效。');
    return {
      status, source, candidateIndex: report.candidateIndex,
      algorithmVersion: text(report.algorithmVersion, 64) || null, model: text(report.model, 120) || null,
      samplingFps: num(report.samplingFps), aspect: num(report.aspect),
      config: report.config ?? null,
      detectedStart: num(report.detectedStart), detectedEnd: num(report.detectedEnd),
      beforeAt: num(report.beforeAt), topAt: num(report.topAt), impactProxyAt: num(report.impactProxyAt),
      quality, wrist, startReason, endReason,
      finalStart: num(report.finalStart), finalEnd: num(report.finalEnd), corrections,
    };
  }
  // Low-level insert; the caller owns any surrounding transaction.
  insertDetectionReport(report, { videoId = null, pendingImportId = null, sourceName = null } = {}) {
    const r = this.normalizeDetectionReport(report), id = randomUUID();
    this.db.prepare(`INSERT INTO detection_reports(id,user_id,video_id,pending_import_id,status,source,candidate_index,source_name,algorithm_version,model,sampling_fps,aspect,config_json,detected_start,detected_end,before_at,top_at,impact_proxy_at,quality,wrist,start_reason,end_reason,final_start,final_end,correction_json,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      id, this.needUser().id, videoId, pendingImportId, r.status, r.source, r.candidateIndex,
      text(sourceName ?? report.sourceName, 255) || null, r.algorithmVersion, r.model, r.samplingFps, r.aspect,
      r.config === null ? null : JSON.stringify(r.config), r.detectedStart, r.detectedEnd, r.beforeAt, r.topAt, r.impactProxyAt,
      r.quality, r.wrist, r.startReason, r.endReason, r.finalStart, r.finalEnd,
      JSON.stringify(r.corrections), new Date().toISOString());
    return id;
  }
  saveDetectionReports(reports, { videoIds = null, pendingImportId = null, sourceName = null } = {}) {
    if (!Array.isArray(reports)) throw Error('检测报告必须是数组。');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const ids = reports.map((report, i) => this.insertDetectionReport(report, { videoId: videoIds ? videoIds[i] : (report.videoId ?? null), pendingImportId, sourceName }));
      this.db.exec('COMMIT'); return ids;
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  detectionReportRow(row) {
    if (!row) return row;
    return { ...row, config: row.config_json ? JSON.parse(row.config_json) : null, corrections: row.correction_json ? JSON.parse(row.correction_json) : [] };
  }
  detectionReportsForVideo(videoId) {
    this.get(videoId); // enforces ownership
    return this.db.prepare('SELECT * FROM detection_reports WHERE video_id=? AND user_id=? ORDER BY candidate_index,id').all(String(videoId), this.needUser().id).map(r => this.detectionReportRow(r));
  }
  detectionReportsForPending(pendingImportId) {
    return this.db.prepare('SELECT * FROM detection_reports WHERE pending_import_id=? AND user_id=? ORDER BY candidate_index,id').all(String(pendingImportId), this.needUser().id).map(r => this.detectionReportRow(r));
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
  delete(id) { const file = this.file(id);fs.rmSync(path.join(path.dirname(file),`${id}.jpg`),{force:true});fs.rmSync(file, { force: true }); this.db.prepare('UPDATE detection_reports SET video_id=NULL WHERE video_id=?').run(id); this.db.prepare('UPDATE focus_attempts SET video_id=NULL WHERE video_id=?').run(id); this.db.prepare('UPDATE stage_observations SET video_id=NULL WHERE video_id=?').run(id); this.db.prepare('DELETE FROM shot_outcomes WHERE video_id=?').run(id); this.db.prepare('DELETE FROM videos WHERE id=?').run(id); }
  // --- Shot outcomes (Task 3) ----------------------------------------------
  // Validate one outcome payload. A carry number is meaningless without its
  // source, and a source without a number carries nothing, so the two are
  // stored together or not at all. Invalid payloads throw before any write,
  // so a rejected save can never leave a half-written row behind.
  normalizeOutcome(outcome) {
    if (!outcome || typeof outcome !== 'object') throw Error('缺少击球结果。');
    const pick = (value, allowed, label) => {
      const v = value === undefined || value === null || value === '' ? 'unknown' : value;
      if (!allowed.includes(v)) throw Error(`无效的${label}。`);
      return v;
    };
    const direction = pick(outcome.direction, OUTCOME_DIRECTIONS, '击球方向');
    const contact = pick(outcome.contact, OUTCOME_CONTACTS, '触球质量');
    let carry = outcome.carry_yards;
    if (carry === undefined || carry === null || carry === '') carry = null;
    else {
      carry = Number(carry);
      if (!Number.isFinite(carry) || carry <= 0 || carry > 600) throw Error('carry 距离须在 0–600 码之间。');
    }
    let source = outcome.carry_source;
    if (source === undefined || source === null || source === '') source = null;
    if (source !== null && !OUTCOME_CARRY_SOURCES.includes(source)) throw Error('无效的 carry 来源。');
    if (carry !== null && source === null) throw Error('填写 carry 距离时必须选择来源（实测或目测）。');
    if (carry === null) source = null;
    return { direction, contact, carry_yards: carry, carry_source: source };
  }
  outcomeRow(row) { return row || null; }
  getOutcome(videoId) {
    this.get(videoId); // enforces ownership
    return this.outcomeRow(this.db.prepare('SELECT video_id,direction,contact,carry_yards,carry_source,created_at,updated_at FROM shot_outcomes WHERE video_id=? AND user_id=?').get(String(videoId), this.needUser().id));
  }
  listOutcomes() {
    return this.db.prepare('SELECT video_id,direction,contact,carry_yards,carry_source,created_at,updated_at FROM shot_outcomes WHERE user_id=?').all(this.needUser().id);
  }
  saveOutcome(videoId, outcome) {
    const video = this.get(videoId); // enforces ownership
    const o = this.normalizeOutcome(outcome), now = new Date().toISOString();
    this.db.prepare(`INSERT INTO shot_outcomes(video_id,user_id,direction,contact,carry_yards,carry_source,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(video_id) DO UPDATE SET direction=excluded.direction,contact=excluded.contact,carry_yards=excluded.carry_yards,carry_source=excluded.carry_source,updated_at=excluded.updated_at`)
      .run(video.id, this.needUser().id, o.direction, o.contact, o.carry_yards, o.carry_source, now, now);
    return this.getOutcome(videoId);
  }
  deleteOutcome(videoId) {
    this.get(videoId); // enforces ownership
    this.db.prepare('DELETE FROM shot_outcomes WHERE video_id=? AND user_id=?').run(String(videoId), this.needUser().id);
  }
  // --- Focus stage (Task 4) -------------------------------------------------
  // Persistence + the transactional session close. The verdict/session/stage
  // rules themselves live in renderer/focus-stage.mjs; the constants and the
  // advance logic below mirror that module exactly and are pinned to the
  // same scenarios by tests on both sides.
  focusStageRow(stageId) {
    if (!FOCUS_STAGE_IDS.includes(stageId)) throw Error('未知的焦点阶段。');
    return this.db.prepare('SELECT * FROM focus_stage_states WHERE user_id=? AND stage_id=?').get(this.needUser().id, stageId) || null;
  }
  getFocusStageState(stageId = FOCUS_STAGE_IDS[0]) {
    const row = this.focusStageRow(stageId);
    if (row) return row;
    // Synthesized default, not a fabricated record: the row is only written
    // once the user actually records an attempt or closes a session.
    return { user_id: this.needUser().id, stage_id: stageId, status: 'active', rule_version: FOCUS_RULE_VERSION, consecutive_passed_sessions: 0, regression_flag: 0, last_session_id: null, created_at: null, updated_at: null };
  }
  ensureFocusStageState(stageId) {
    const now = new Date().toISOString();
    this.db.prepare(`INSERT INTO focus_stage_states(user_id,stage_id,status,rule_version,consecutive_passed_sessions,regression_flag,last_session_id,created_at,updated_at)
      VALUES(?,?,'active',?,0,0,NULL,?,?) ON CONFLICT(user_id,stage_id) DO NOTHING`).run(this.needUser().id, stageId, FOCUS_RULE_VERSION, now, now);
    return this.focusStageRow(stageId);
  }
  createPracticeSession() {
    const open = this.openPracticeSession();
    if (open) return open;
    const id = randomUUID(), now = new Date().toISOString();
    this.db.prepare('INSERT INTO practice_sessions(id,user_id,started_at,ended_at,status) VALUES(?,?,?,NULL,?)').run(id, this.needUser().id, now, 'open');
    return this.practiceSession(id);
  }
  openPracticeSession() {
    return this.db.prepare("SELECT * FROM practice_sessions WHERE user_id=? AND status='open' ORDER BY started_at DESC LIMIT 1").get(this.needUser().id) || null;
  }
  practiceSession(id) {
    const row = this.db.prepare('SELECT * FROM practice_sessions WHERE id=? AND user_id=?').get(String(id), this.needUser().id);
    if (!row) throw Error('找不到这次练习。');
    return row;
  }
  focusAttempts(sessionId) {
    this.practiceSession(sessionId); // enforces ownership
    return this.db.prepare('SELECT * FROM focus_attempts WHERE session_id=? AND user_id=? ORDER BY rowid').all(String(sessionId), this.needUser().id);
  }
  addFocusAttempt(attempt) {
    if (!attempt || typeof attempt !== 'object') throw Error('缺少阶段检查记录。');
    const stageId = attempt.stageId || FOCUS_STAGE_IDS[0];
    if (!FOCUS_STAGE_IDS.includes(stageId)) throw Error('未知的焦点阶段。');
    const session = this.practiceSession(attempt.sessionId);
    if (session.status !== 'open') throw Error('这次练习已经关闭，不能再加入记录。');
    const video = this.get(attempt.videoId); // enforces ownership
    if (!FOCUS_VERDICTS.includes(attempt.verdict)) throw Error('无效的阶段判定。');
    if (!FOCUS_REASONS.includes(attempt.reasonCode)) throw Error('无效的判定原因。');
    const checkPerformed = attempt.checkPerformed ?? null;
    if (checkPerformed !== null && !FOCUS_CHECK_VALUES.includes(checkPerformed)) throw Error('无效的停顿检查选项。');
    const positionResult = attempt.positionResult ?? null;
    if (positionResult !== null && !FOCUS_POSITION_VALUES.includes(positionResult)) throw Error('无效的杆头杆面选项。');
    const source = attempt.source || 'manual_confirm';
    if (source !== 'manual_confirm') throw Error('阶段判定目前只接受人工确认。');
    const keyframeTime = attempt.keyframeTime === undefined || attempt.keyframeTime === null ? null : Number(attempt.keyframeTime);
    if (keyframeTime !== null && !Number.isFinite(keyframeTime)) throw Error('关键帧时间无效。');
    let supersedes = null;
    if (attempt.supersedesAttemptId) {
      const old = this.db.prepare('SELECT * FROM focus_attempts WHERE id=? AND user_id=?').get(String(attempt.supersedesAttemptId), this.needUser().id);
      if (!old || old.session_id !== session.id || old.video_id !== video.id || old.stage_id !== stageId) throw Error('要纠正的记录不存在或不属于这一杆。');
      if (this.db.prepare('SELECT id FROM focus_attempts WHERE supersedes_attempt_id=?').get(old.id)) throw Error('这条记录已经被纠正过了。');
      supersedes = old.id;
    }
    const id = randomUUID(), now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.ensureFocusStageState(stageId);
      this.db.prepare(`INSERT INTO focus_attempts(id,user_id,stage_id,rule_version,session_id,video_id,verdict,reason_code,keyframe_time,keyframe_method,check_performed,position_result,source,supersedes_attempt_id,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, this.needUser().id, stageId, text(attempt.ruleVersion, 64) || FOCUS_RULE_VERSION, session.id, video.id,
        attempt.verdict, attempt.reasonCode, keyframeTime, text(attempt.keyframeMethod, 64) || null, checkPerformed, positionResult, source, supersedes, now);
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    return this.db.prepare('SELECT * FROM focus_attempts WHERE id=?').get(id);
  }
  // Mirror of latestAttempts() in renderer/focus-stage.mjs.
  latestFocusAttempts(attempts) {
    const superseded = new Set(attempts.map(a => a.supersedes_attempt_id).filter(Boolean));
    const byVideo = new Map();
    for (const attempt of attempts) {
      if (superseded.has(attempt.id)) continue;
      const prev = byVideo.get(attempt.video_id);
      if (!prev || String(attempt.created_at) >= String(prev.created_at)) byVideo.set(attempt.video_id, attempt);
    }
    // Stable sort by created_at only; equal timestamps keep insertion (rowid)
    // order from the queries above. Never tie-break on the random UUID.
    return [...byVideo.values()].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  }
  // Close a session and advance the stage in ONE transaction: a session is
  // never half-closed, and the stage streak never moves without its session.
  // Fewer than 3 counted swings refuses the close and changes nothing.
  closePracticeSession(sessionId) {
    const session = this.practiceSession(sessionId);
    if (session.status !== 'open') throw Error('这次练习已经关闭。');
    const stageId = FOCUS_STAGE_IDS[0];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const attempts = this.db.prepare('SELECT * FROM focus_attempts WHERE session_id=? AND user_id=? ORDER BY rowid').all(session.id, this.needUser().id);
      const counted = this.latestFocusAttempts(attempts).slice(0, FOCUS_SESSION_ATTEMPTS);
      if (counted.length < FOCUS_SESSION_ATTEMPTS) throw Error(`本次练习还差 ${FOCUS_SESSION_ATTEMPTS - counted.length} 杆才满 ${FOCUS_SESSION_ATTEMPTS} 杆，保持打开。`);
      const passes = counted.filter(a => a.verdict === 'PASS').length;
      const status = passes >= FOCUS_SESSION_PASS_COUNT ? 'passed' : 'failed';
      const now = new Date().toISOString();
      this.db.prepare('UPDATE practice_sessions SET status=?,ended_at=? WHERE id=?').run(status, now, session.id);
      let state = this.ensureFocusStageState(stageId);
      // Mirror of advanceStage() in renderer/focus-stage.mjs.
      if (state.status === 'cleared') {
        if (status === 'failed' && !state.regression_flag) {
          this.db.prepare('UPDATE focus_stage_states SET regression_flag=1,last_session_id=?,updated_at=? WHERE user_id=? AND stage_id=?').run(session.id, now, this.needUser().id, stageId);
        } else {
          this.db.prepare('UPDATE focus_stage_states SET last_session_id=?,updated_at=? WHERE user_id=? AND stage_id=?').run(session.id, now, this.needUser().id, stageId);
        }
      } else if (status === 'passed') {
        const streak = state.consecutive_passed_sessions + 1;
        this.db.prepare('UPDATE focus_stage_states SET consecutive_passed_sessions=?,status=?,last_session_id=?,updated_at=? WHERE user_id=? AND stage_id=?')
          .run(streak, streak >= FOCUS_SESSIONS_TO_CLEAR ? 'cleared' : 'active', session.id, now, this.needUser().id, stageId);
      } else {
        this.db.prepare('UPDATE focus_stage_states SET consecutive_passed_sessions=0,last_session_id=?,updated_at=? WHERE user_id=? AND stage_id=?').run(session.id, now, this.needUser().id, stageId);
      }
      this.db.exec('COMMIT');
      return { session: this.practiceSession(session.id), evaluation: { status, counted: counted.length, passes, verdicts: counted.map(a => a.verdict) }, state: this.focusStageRow(stageId) };
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  // --- Stage observations (segment 2: Stage 2-4, observation mode only) ----
  // Measurement rules live in renderer/stage-observations.mjs; this layer
  // only validates and persists. Observation stages NEVER judge: a payload
  // carrying a verdict is rejected outright, and the focus-stage machinery
  // above stays Stage 1-only (FOCUS_STAGE_IDS), so an observation can never
  // advance, clear or re-lock anything.
  normalizeStageObservation(observation) {
    if (!observation || typeof observation !== 'object') throw Error('缺少观察记录。');
    if (observation.verdict !== undefined && observation.verdict !== null) throw Error('观察阶段只记录测量值，不接受任何判定。');
    if (!OBSERVATION_STAGE_IDS.includes(observation.stageId)) throw Error('未知的观察阶段。');
    const method = text(observation.method, 64);
    if (!method) throw Error('观察记录缺少测量方法。');
    if (!OBSERVATION_STATUSES.includes(observation.status)) throw Error('无效的观察状态。');
    const reason = observation.reason ?? null;
    if (reason !== null && !OBSERVATION_REASONS.includes(reason)) throw Error('无效的观察原因。');
    if (observation.status === 'unmeasurable' && reason === null) throw Error('不可测的观察必须说明原因。');
    const values = observation.values ?? null;
    if (values !== null && (typeof values !== 'object' || Array.isArray(values))) throw Error('观察数值无效。');
    if (observation.status === 'measured') {
      const any = values && Object.values(values).some(m => m && Number.isFinite(m.value));
      if (!any) throw Error('状态为已测量的观察至少要有一个数值。');
    }
    const json = v => v == null ? null : JSON.stringify(v);
    if (json(values) && json(values).length > 64 * 1024) throw Error('观察数值过大。');
    return {
      stageId: observation.stageId, method,
      status: observation.status, reason,
      values, details: observation.details ?? null,
      markers: observation.markers ?? null,
      analysisVersion: text(observation.analysisVersion, 64) || null,
      angle: text(observation.angle, 20) || null,
    };
  }
  stageObservationRow(row) {
    if (!row) return row;
    const parse = v => v ? JSON.parse(v) : null;
    return { ...row, values: parse(row.values_json), details: parse(row.details_json), markers: parse(row.markers_json) };
  }
  saveStageObservation(observation) {
    const o = this.normalizeStageObservation(observation);
    const video = this.get(observation.videoId); // enforces ownership
    const id = randomUUID(), now = new Date().toISOString();
    this.db.prepare(`INSERT INTO stage_observations(id,user_id,stage_id,method,video_id,status,reason_code,values_json,details_json,markers_json,analysis_version,angle,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, this.needUser().id, o.stageId, o.method, video.id, o.status, o.reason,
      o.values === null ? null : JSON.stringify(o.values), o.details === null ? null : JSON.stringify(o.details),
      o.markers === null ? null : JSON.stringify(o.markers), o.analysisVersion, o.angle, now);
    return this.stageObservationRow(this.db.prepare('SELECT * FROM stage_observations WHERE id=?').get(id));
  }
  stageObservations(stageId) {
    if (!OBSERVATION_STAGE_IDS.includes(stageId)) throw Error('未知的观察阶段。');
    return this.db.prepare('SELECT * FROM stage_observations WHERE user_id=? AND stage_id=? ORDER BY rowid').all(this.needUser().id, stageId).map(r => this.stageObservationRow(r));
  }
  close() { this.db.close(); }
}
const OUTCOME_DIRECTIONS = ['left', 'straight', 'right', 'unknown'];
const OUTCOME_CONTACTS = ['solid', 'thin', 'fat', 'toe', 'heel', 'unknown'];
const OUTCOME_CARRY_SOURCES = ['launch_monitor', 'measured_course', 'visual_estimate'];
// Focus stage mirrors of renderer/focus-stage.mjs (STAGE1_CONFIG). Stage 1
// is the only FOCUS stage; Stage 2-4 below are observation stages (mirrors
// of renderer/stage-observations.mjs) and deliberately never enter this
// session/attempt machinery.
const FOCUS_STAGE_IDS = ['stage1-waist-takeaway'];
const FOCUS_RULE_VERSION = 'focus-stage-1';
const FOCUS_VERDICTS = ['PASS', 'FAIL', 'UNCERTAIN'];
const FOCUS_REASONS = ['OK', 'CLUBHEAD_INSIDE', 'CLUBFACE_SKY', 'CHECK_NOT_PERFORMED', 'KEYFRAME_UNCLEAR', 'WRONG_ANGLE', 'FPS_OR_TIMEBASE_INSUFFICIENT', 'MARKERS_UNCONFIRMED'];
const FOCUS_CHECK_VALUES = ['done', 'not_done', 'unclear'];
const FOCUS_POSITION_VALUES = ['outside_ok', 'clubhead_inside', 'clubface_sky', 'unclear'];
const FOCUS_SESSION_ATTEMPTS = 3;
const FOCUS_SESSION_PASS_COUNT = 2;
const FOCUS_SESSIONS_TO_CLEAR = 2;
// Observation stage mirrors of renderer/stage-observations.mjs.
const OBSERVATION_STAGE_IDS = ['stage2-top-position', 'stage3-downswing-path', 'stage4-finish-stability'];
const OBSERVATION_STATUSES = ['measured', 'unmeasurable'];
const OBSERVATION_REASONS = ['OK', 'NO_MARKERS', 'MARKERS_UNCONFIRMED', 'WRONG_ANGLE', 'ANGLE_LIMITED', 'INSUFFICIENT_KEYPOINTS', 'INSUFFICIENT_FRAMES', 'POSE_GAP', 'CROSSING_NOT_FOUND'];
module.exports = { Store, MAX_VIDEO, OUTCOME_DIRECTIONS, OUTCOME_CONTACTS, OUTCOME_CARRY_SOURCES, FOCUS_STAGE_IDS, FOCUS_VERDICTS, FOCUS_REASONS, OBSERVATION_STAGE_IDS, OBSERVATION_STATUSES, OBSERVATION_REASONS };
