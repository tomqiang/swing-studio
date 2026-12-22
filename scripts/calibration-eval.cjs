'use strict';
// Calibration evaluator (Segment 3). Compares the app's stored evidence
// against a human-labelled manifest — the "standard answers" — and reports
// how far off the machine is. It never judges the observation stages
// (Stage 2-4): for those it reports coverage only, because their thresholds
// are still provisional (see calibration/README.md).
//
// Timelines: every human label in the manifest is in CLIP-LOCAL seconds
// (what you see playing the saved clip). Analysis markers are clip-local
// too. Detection reports are stored in SOURCE-video seconds, so the loader
// subtracts videos.source_start before comparing.
//
// Usage:
//   node scripts/calibration-eval.cjs --manifest calibration/manifest.json \
//     --db "C:\Users\<you>\AppData\Local\SwingStudio\studio.sqlite" \
//     [--out calibration/report.json] [--user <userId>]
// Exit code 0 even when there is nothing to compare (an empty manifest is a
// valid state, not an error); 1 only for unreadable inputs.

const fs = require('node:fs');
const path = require('node:path');

const VERDICTS = ['PASS', 'FAIL', 'UNCERTAIN'];
const OBSERVATION_STAGES = ['stage2-top-position', 'stage3-downswing-path', 'stage4-finish-stability'];
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested without a database)
// ---------------------------------------------------------------------------

function errorStats(errors) {
  if (!errors.length) return { count: 0, medianAbs: null, maxAbs: null, meanAbs: null };
  const sorted = [...errors].sort((a, b) => a - b);
  const mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const round = v => Math.round(v * 1000) / 1000;
  return { count: errors.length, medianAbs: round(mid), maxAbs: round(sorted[sorted.length - 1]), meanAbs: round(errors.reduce((s, v) => s + v, 0) / errors.length) };
}

// Derive the human's overall Stage 1 verdict from the labelled components,
// using the same semantics the app documents: not performing the pause check
// is neither a pass nor a fault (UNCERTAIN), any unclear component makes the
// label UNCERTAIN, a clubhead-inside or clubface-sky keyframe is a FAIL, and
// a performed check with a clean keyframe is a PASS. An explicit `verdict`
// in the manifest always wins.
function humanStage1Verdict(stage1) {
  if (!stage1) return null;
  if (VERDICTS.includes(stage1.verdict)) return stage1.verdict;
  const check = stage1.checkPerformed, head = stage1.clubheadPosition, face = stage1.clubface;
  if (check == null && head == null && face == null) return null;
  if (check === 'not_done') return 'UNCERTAIN';
  if (check !== 'done' || head == null || face == null || head === 'unclear' || face === 'unclear') return 'UNCERTAIN';
  if (head === 'inside' || face === 'sky') return 'FAIL';
  return 'PASS';
}

// The original automatic detection for a video: source='auto' rows only
// (manual/correction rows carry no automatic event times), earliest first.
function originalDetection(reports) {
  const auto = reports.filter(r => r && r.video_id && (r.source === 'auto' || r.source == null));
  const pool = auto.length ? auto : reports.filter(r => r && r.video_id);
  return [...pool].sort((a, b) =>
    String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')) ||
    (a.candidate_index ?? 0) - (b.candidate_index ?? 0) ||
    String(a.id ?? '').localeCompare(String(b.id ?? '')))[0] || null;
}

// Latest counting attempt per video, mirroring renderer/focus-stage.mjs
// latestAttempts(): superseded records never count.
function latestAttemptsByVideo(attempts) {
  const superseded = new Set(attempts.map(a => a?.supersedes_attempt_id).filter(Boolean));
  const byVideo = new Map();
  for (const a of attempts) {
    if (!a || !a.video_id || superseded.has(a.id)) continue;
    const prev = byVideo.get(a.video_id);
    if (!prev || String(a.created_at ?? '') >= String(prev.created_at ?? '')) byVideo.set(a.video_id, a);
  }
  return byVideo;
}

// Latest observation per (video, stage): input is in insertion order, so a
// later row wins — same rule as summarizeObservations in the renderer.
function latestObservations(observations) {
  const map = new Map();
  for (const o of observations) {
    if (!o || !o.video_id || !o.stage_id) continue;
    map.set(`${o.video_id}|${o.stage_id}`, o);
  }
  return map;
}

function evaluateCalibration({ samples = [], videos = {}, detectionReports = [], focusAttempts = [], stageObservations = [] } = {}) {
  const report = {
    samples: samples.length,
    detection: null, freeze: null, stage1Agreement: null, observationCoverage: null,
  };

  // ① Detection boundary error: stored top / impact-proxy vs human markers.
  {
    const reportsByVideo = new Map();
    for (const r of detectionReports) {
      if (!r?.video_id) continue;
      if (!reportsByVideo.has(r.video_id)) reportsByVideo.set(r.video_id, []);
      reportsByVideo.get(r.video_id).push(r);
    }
    const perVideo = [];
    let compared = 0, missingReport = 0, missingEvents = 0;
    const topErrors = [], impactErrors = [];
    for (const s of samples) {
      const top = num(s.markers?.top), impact = num(s.markers?.impact);
      if (top == null && impact == null) continue;
      compared++;
      const det = originalDetection(reportsByVideo.get(s.videoId) || []);
      if (!det) { missingReport++; perVideo.push({ videoId: s.videoId, status: 'missing_report' }); continue; }
      const offset = num(videos[s.videoId]?.source_start) ?? 0;
      const entry = { videoId: s.videoId, status: 'compared', topError: null, impactError: null };
      if (top != null && num(det.top_at) != null) { entry.topError = Math.abs(det.top_at - offset - top); topErrors.push(entry.topError); }
      if (impact != null && num(det.impact_proxy_at) != null) { entry.impactError = Math.abs(det.impact_proxy_at - offset - impact); impactErrors.push(entry.impactError); }
      if (entry.topError == null && entry.impactError == null) { missingEvents++; entry.status = 'missing_events'; }
      perVideo.push(entry);
    }
    report.detection = {
      samplesWithMarkers: compared, missingReport, missingEvents,
      top: errorStats(topErrors), impact: errorStats(impactErrors),
      note: 'Detection times are stored in source-video seconds; videos.source_start was subtracted before comparing.',
      perVideo,
    };
  }

  // ② Freeze: human settled point vs the settled point stored in the
  // analysis, plus stored freezeDuration vs the human freeze span.
  {
    const settledErrors = [], freezeErrors = [];
    let compared = 0, missingSystem = 0;
    const perVideo = [];
    for (const s of samples) {
      const settled = num(s.settled);
      if (settled == null) continue;
      compared++;
      const analysis = videos[s.videoId]?.analysis || null;
      const sysSettled = num(analysis?.markers?.settledAt);
      if (sysSettled == null) { missingSystem++; perVideo.push({ videoId: s.videoId, status: 'missing_system_settled' }); continue; }
      const entry = { videoId: s.videoId, status: 'compared', settledError: Math.abs(sysSettled - settled), freezeError: null };
      settledErrors.push(entry.settledError);
      const humanFreeze = num(s.markers?.address) != null ? s.markers.address - settled : null;
      const sysFreeze = num(analysis?.metrics?.freezeDuration);
      if (humanFreeze != null && sysFreeze != null) { entry.freezeError = Math.abs(sysFreeze - humanFreeze); freezeErrors.push(entry.freezeError); }
      perVideo.push(entry);
    }
    report.freeze = {
      samplesWithSettled: compared, missingSystem,
      settled: errorStats(settledErrors), freezeDuration: errorStats(freezeErrors),
      perVideo,
    };
  }

  // ③ Stage 1 verdict agreement: confusion counts (human rows x app cols).
  {
    const byVideo = latestAttemptsByVideo(focusAttempts.filter(a => !a.stage_id || a.stage_id === 'stage1-waist-takeaway'));
    const confusion = Object.fromEntries(VERDICTS.map(h => [h, Object.fromEntries(VERDICTS.map(a => [a, 0]))]));
    let compared = 0, agreed = 0, missingAttempt = 0;
    const disagreements = [];
    for (const s of samples) {
      const human = humanStage1Verdict(s.stage1);
      if (!human) continue;
      const attempt = byVideo.get(s.videoId);
      if (!attempt?.verdict) { missingAttempt++; continue; }
      const app = VERDICTS.includes(attempt.verdict) ? attempt.verdict : 'UNCERTAIN';
      compared++;
      confusion[human][app]++;
      if (human === app) agreed++; else disagreements.push({ videoId: s.videoId, human, app, appReason: attempt.reason_code ?? null });
    }
    report.stage1Agreement = {
      compared, missingAttempt,
      agreementRate: compared ? Math.round((agreed / compared) * 1000) / 1000 : null,
      confusion, disagreements,
    };
  }

  // ④ Stage 2-4 coverage only — observation stages have no ground truth to
  // agree or disagree with yet, just "could it measure this swing, and if
  // not, why not".
  {
    const latest = latestObservations(stageObservations);
    const byStage = {};
    for (const stageId of OBSERVATION_STAGES) {
      let measured = 0; const reasons = {};
      for (const s of samples) {
        const o = latest.get(`${s.videoId}|${stageId}`);
        if (!o) { reasons.NO_RECORD = (reasons.NO_RECORD || 0) + 1; continue; }
        if (o.status === 'measured') measured++;
        else { const r = o.reason_code || 'UNKNOWN'; reasons[r] = (reasons[r] || 0) + 1; }
      }
      byStage[stageId] = {
        samples: samples.length, measured,
        coverageRate: samples.length ? Math.round((measured / samples.length) * 1000) / 1000 : null,
        unmeasurableReasons: reasons,
      };
    }
    report.observationCoverage = byStage;
  }

  return report;
}

// ---------------------------------------------------------------------------
// Manifest handling
// ---------------------------------------------------------------------------

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw Error('标注文件必须是一个 JSON 对象。');
  if (manifest.kind === 'calibration-draft' || manifest.entries) throw Error('待标注草稿不能作为金标准，请先人工核对并导出标注。');
  if (manifest.samples != null && !Array.isArray(manifest.samples)) throw Error('标注文件的 samples 必须是数组。');
  const samples = [], warnings = [];
  (manifest.samples || []).forEach((s, i) => {
    if (!s || typeof s !== 'object' || typeof s.videoId !== 'string' || !s.videoId) { warnings.push(`samples[${i}] 缺少 videoId，已跳过。`); return; }
    if (s.reviewStatus != null && s.reviewStatus !== 'reviewed') throw Error(`samples[${i}] 尚未人工核对。`);
    if (manifest.version >= 2 && (!s.labeledBy?.trim() || !s.labeledAt || s.reviewStatus !== 'reviewed')) throw Error(`samples[${i}] 缺少人工核对记录。`);
    samples.push(s);
  });
  return { samples, warnings };
}

// ---------------------------------------------------------------------------
// Database loading (read-only; tolerant of old databases missing tables)
// ---------------------------------------------------------------------------

function loadCalibrationData(dbPath, { userId = null } = {}) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
    const rows = (sql, ...args) => db.prepare(sql).all(...args);
    const userFilter = (col) => userId ? ` AND ${col}=?` : '';
    const userArgs = userId ? [userId] : [];

    const videos = {};
    if (tables.has('videos')) {
      const columns = new Set(rows('PRAGMA table_info(videos)').map(c => c.name));
      const sourceStart = columns.has('source_start') ? 'source_start' : 'NULL AS source_start';
      for (const v of rows(`SELECT id, ${sourceStart}, analysis FROM videos WHERE 1=1${userFilter('user_id')}`, ...userArgs)) {
        let analysis = null;
        if (v.analysis) { try { analysis = JSON.parse(v.analysis); } catch { analysis = null; } }
        videos[v.id] = { source_start: num(v.source_start), analysis };
      }
    }
    const detectionReports = tables.has('detection_reports')
      ? rows(`SELECT id, video_id, source, status, candidate_index, top_at, impact_proxy_at, created_at FROM detection_reports WHERE video_id IS NOT NULL${userFilter('user_id')}`, ...userArgs) : [];
    const focusAttempts = tables.has('focus_attempts')
      ? rows(`SELECT id, video_id, stage_id, verdict, reason_code, supersedes_attempt_id, created_at FROM focus_attempts WHERE video_id IS NOT NULL${userFilter('user_id')}`, ...userArgs) : [];
    const stageObservations = tables.has('stage_observations')
      ? rows(`SELECT video_id, stage_id, status, reason_code, created_at FROM stage_observations WHERE video_id IS NOT NULL${userFilter('user_id')} ORDER BY rowid`, ...userArgs) : [];
    return { videos, detectionReports, focusAttempts, stageObservations, tablesPresent: [...tables] };
  } finally { db.close(); }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function formatSummary(report, { manifestPath, dbPath }) {
  const lines = [];
  const stats = s => s.count ? `n=${s.count} 中位误差 ${s.medianAbs}s 最大 ${s.maxAbs}s` : '无可比样本';
  lines.push('校准评估（人工标注 vs App 存储结果）');
  lines.push(`标注：${manifestPath}　数据库：${dbPath}`);
  lines.push(`样本总数：${report.samples}`);
  if (!report.samples) lines.push('（无样本：先按 calibration/README.md 标注，再跑一次。）');
  const d = report.detection;
  lines.push(`① 检测边界：标了 markers 的样本 ${d.samplesWithMarkers}，缺检测报告 ${d.missingReport}，报告缺事件时间 ${d.missingEvents}`);
  lines.push(`   top：${stats(d.top)}；impact：${stats(d.impact)}`);
  const f = report.freeze;
  lines.push(`② 冻结：标了站定点的样本 ${f.samplesWithSettled}，系统无站定点 ${f.missingSystem}`);
  lines.push(`   站定点：${stats(f.settled)}；冻结时长：${stats(f.freezeDuration)}`);
  const a = report.stage1Agreement;
  lines.push(`③ Stage 1 一致率：可比 ${a.compared}，缺判定记录 ${a.missingAttempt}，一致率 ${a.agreementRate == null ? '—' : (a.agreementRate * 100).toFixed(1) + '%'}`);
  lines.push('④ Stage 2–4 覆盖率（观察期只报覆盖，不评对错）：');
  for (const [stage, c] of Object.entries(report.observationCoverage)) {
    const reasons = Object.entries(c.unmeasurableReasons).map(([k, v]) => `${k}×${v}`).join('、') || '无';
    lines.push(`   ${stage}：测出 ${c.measured}/${c.samples}（${c.coverageRate == null ? '—' : (c.coverageRate * 100).toFixed(1) + '%'}），不可测原因：${reasons}`);
  }
  return lines.join('\n');
}

function main(argv) {
  const args = { manifest: null, db: null, out: null, user: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--manifest') args.manifest = argv[++i];
    else if (a === '--db') args.db = argv[++i];
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--user') args.user = argv[++i];
    else if (a === '--help' || a === '-h') { console.log('用法：node scripts/calibration-eval.cjs --manifest <manifest.json> --db <studio.sqlite> [--out <report.json>] [--user <userId>]'); return 0; }
    else { console.error(`未知参数：${a}`); return 1; }
  }
  if (!args.manifest || !args.db) { console.error('必须提供 --manifest 和 --db。'); return 1; }
  if (!fs.existsSync(args.manifest)) { console.error(`标注文件不存在：${args.manifest}`); return 1; }
  if (!fs.existsSync(args.db)) { console.error(`数据库不存在：${args.db}`); return 1; }
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(args.manifest, 'utf8')); }
  catch (e) { console.error(`标注文件不是合法 JSON：${e.message}`); return 1; }
  let samples, warnings;
  try { ({ samples, warnings } = validateManifest(manifest)); }
  catch (e) { console.error(e.message); return 1; }
  for (const w of warnings) console.error(`警告：${w}`);
  if (manifest.userId && args.user && manifest.userId !== args.user) { console.error('标注档案与 --user 不一致。'); return 1; }
  args.user = args.user || manifest.userId || null;
  const data = loadCalibrationData(args.db, { userId: args.user });
  const report = evaluateCalibration({ samples, ...data });
  report.meta = {
    generatedAt: new Date().toISOString(),
    manifest: args.manifest, db: args.db, user: args.user,
    manifestWarnings: warnings,
    tablesPresent: data.tablesPresent,
  };
  console.log(formatSummary(report, { manifestPath: args.manifest, dbPath: args.db }));
  if (args.out) {
    fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
    fs.writeFileSync(args.out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log(`报告已写入：${args.out}`);
  }
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { evaluateCalibration, humanStage1Verdict, originalDetection, latestAttemptsByVideo, latestObservations, errorStats, validateManifest, loadCalibrationData, formatSummary };
