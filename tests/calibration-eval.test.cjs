const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const {
  evaluateCalibration, humanStage1Verdict, originalDetection,
  latestAttemptsByVideo, errorStats, validateManifest, loadCalibrationData,
} = require('../scripts/calibration-eval.cjs');

test('errorStats: empty is nulls, values are median/max/mean of absolute errors', () => {
  assert.deepEqual(errorStats([]), { count: 0, medianAbs: null, maxAbs: null, meanAbs: null });
  assert.deepEqual(errorStats([0.3, 0.1, 0.2]), { count: 3, medianAbs: 0.2, maxAbs: 0.3, meanAbs: 0.2 });
  assert.deepEqual(errorStats([0.1, 0.4]), { count: 2, medianAbs: 0.25, maxAbs: 0.4, meanAbs: 0.25 });
});

test('humanStage1Verdict: components derive the label, explicit verdict wins', () => {
  assert.equal(humanStage1Verdict(null), null);
  assert.equal(humanStage1Verdict({}), null);
  assert.equal(humanStage1Verdict({ checkPerformed: 'done', clubheadPosition: 'outside', clubface: 'square' }), 'PASS');
  assert.equal(humanStage1Verdict({ checkPerformed: 'done', clubheadPosition: 'inside', clubface: 'square' }), 'FAIL');
  assert.equal(humanStage1Verdict({ checkPerformed: 'done', clubheadPosition: 'outside', clubface: 'sky' }), 'FAIL');
  // Not performing the check is neither pass nor fault.
  assert.equal(humanStage1Verdict({ checkPerformed: 'not_done', clubheadPosition: 'inside', clubface: 'sky' }), 'UNCERTAIN');
  assert.equal(humanStage1Verdict({ checkPerformed: 'done', clubheadPosition: 'unclear', clubface: 'square' }), 'UNCERTAIN');
  assert.equal(humanStage1Verdict({ checkPerformed: 'unclear', clubheadPosition: 'outside', clubface: 'square' }), 'UNCERTAIN');
  assert.equal(humanStage1Verdict({ verdict: 'FAIL', checkPerformed: 'done', clubheadPosition: 'outside', clubface: 'square' }), 'FAIL');
});

test('originalDetection prefers the earliest auto report over manual/correction rows', () => {
  const rows = [
    { id: 'm', video_id: 'v', source: 'manual', created_at: '2026-01-01T00:00:00Z', top_at: null },
    { id: 'a2', video_id: 'v', source: 'auto', created_at: '2026-01-02T00:00:00Z', top_at: 3 },
    { id: 'a1', video_id: 'v', source: 'auto', created_at: '2026-01-01T12:00:00Z', top_at: 2 },
  ];
  assert.equal(originalDetection(rows).id, 'a1');
  assert.equal(originalDetection([]), null);
});

test('latestAttemptsByVideo ignores superseded records', () => {
  const byVideo = latestAttemptsByVideo([
    { id: 'old', video_id: 'v', verdict: 'FAIL', created_at: '2026-01-01T00:00:00Z' },
    { id: 'new', video_id: 'v', verdict: 'PASS', created_at: '2026-01-01T01:00:00Z', supersedes_attempt_id: 'old' },
  ]);
  assert.equal(byVideo.get('v').verdict, 'PASS');
});

const SAMPLES = [
  {
    videoId: 'v1',
    markers: { address: 0.8, top: 1.3, impact: 1.56 },
    settled: 0.07,
    stage1: { checkPerformed: 'done', clubheadPosition: 'outside', clubface: 'sky' }, // human: FAIL
  },
  {
    videoId: 'v2',
    markers: { address: 2.1, top: 2.62, impact: 2.88 },
    settled: null,
    stage1: { checkPerformed: 'done', clubheadPosition: 'outside', clubface: 'square' }, // human: PASS
  },
  {
    videoId: 'v3',
    settled: null,
    stage1: { checkPerformed: 'not_done' }, // human: UNCERTAIN, but no app attempt -> missing
  },
];
const DATA = {
  samples: SAMPLES,
  videos: {
    v1: { source_start: 6.0, analysis: { markers: { settledAt: 0.17 }, metrics: { freezeDuration: 0.83 } } },
    v2: { source_start: null, analysis: null },
    v3: { source_start: null, analysis: null },
  },
  detectionReports: [
    // Source-timeline times: local top = 7.42 - 6.0 = 1.42 (err 0.12), impact = 1.60 (err 0.04).
    { id: 'r1', video_id: 'v1', source: 'auto', candidate_index: 0, top_at: 7.42, impact_proxy_at: 7.6, created_at: '2026-01-01T00:00:00Z' },
    { id: 'r2', video_id: 'v1', source: 'manual', candidate_index: 0, top_at: null, impact_proxy_at: null, created_at: '2026-01-03T00:00:00Z' },
  ],
  focusAttempts: [
    { id: 'a-old', video_id: 'v1', stage_id: 'stage1-waist-takeaway', verdict: 'FAIL', reason_code: 'CLUBFACE_SKY', created_at: '2026-01-01T00:00:00Z' },
    { id: 'a-new', video_id: 'v1', stage_id: 'stage1-waist-takeaway', verdict: 'PASS', reason_code: 'OK', supersedes_attempt_id: 'a-old', created_at: '2026-01-01T02:00:00Z' },
    { id: 'a2', video_id: 'v2', stage_id: 'stage1-waist-takeaway', verdict: 'PASS', reason_code: 'OK', created_at: '2026-01-01T00:00:00Z' },
  ],
  stageObservations: [
    { video_id: 'v1', stage_id: 'stage2-top-position', status: 'measured', reason_code: null },
    { video_id: 'v1', stage_id: 'stage3-downswing-path', status: 'unmeasurable', reason_code: 'INSUFFICIENT_KEYPOINTS' },
    { video_id: 'v2', stage_id: 'stage2-top-position', status: 'unmeasurable', reason_code: 'POSE_GAP' },
    { video_id: 'v2', stage_id: 'stage2-top-position', status: 'measured', reason_code: null }, // later row wins
  ],
};

test('evaluateCalibration: detection errors are computed in clip-local time', () => {
  const r = evaluateCalibration(DATA);
  assert.equal(r.samples, 3);
  assert.equal(r.detection.samplesWithMarkers, 2);
  assert.equal(r.detection.missingReport, 1); // v2 has markers but no report
  assert.equal(r.detection.missingEvents, 0);
  assert.deepEqual(r.detection.top, { count: 1, medianAbs: 0.12, maxAbs: 0.12, meanAbs: 0.12 });
  assert.deepEqual(r.detection.impact, { count: 1, medianAbs: 0.04, maxAbs: 0.04, meanAbs: 0.04 });
});

test('evaluateCalibration: freeze compares settled point and freeze span', () => {
  const r = evaluateCalibration(DATA);
  assert.equal(r.freeze.samplesWithSettled, 1);
  assert.equal(r.freeze.missingSystem, 0);
  assert.equal(r.freeze.settled.medianAbs, 0.1); // |0.17 - 0.07|
  assert.equal(r.freeze.freezeDuration.medianAbs, 0.1); // |0.83 - (0.8 - 0.07)|
});

test('evaluateCalibration: stage 1 confusion counts only the latest attempt', () => {
  const r = evaluateCalibration(DATA);
  const a = r.stage1Agreement;
  assert.equal(a.compared, 2);
  assert.equal(a.missingAttempt, 1); // v3 labelled but never judged in the app
  assert.equal(a.agreementRate, 0.5);
  assert.equal(a.confusion.FAIL.PASS, 1); // human FAIL, app said PASS (superseding record)
  assert.equal(a.confusion.PASS.PASS, 1);
  assert.equal(a.disagreements.length, 1);
  assert.equal(a.disagreements[0].videoId, 'v1');
});

test('evaluateCalibration: observation stages report coverage, never accuracy', () => {
  const r = evaluateCalibration(DATA);
  const cov = r.observationCoverage;
  assert.equal(cov['stage2-top-position'].measured, 2);
  assert.equal(cov['stage2-top-position'].coverageRate, 0.667);
  assert.deepEqual(cov['stage2-top-position'].unmeasurableReasons, { NO_RECORD: 1 });
  assert.equal(cov['stage3-downswing-path'].measured, 0);
  assert.deepEqual(cov['stage3-downswing-path'].unmeasurableReasons, { INSUFFICIENT_KEYPOINTS: 1, NO_RECORD: 2 });
  assert.deepEqual(cov['stage4-finish-stability'].unmeasurableReasons, { NO_RECORD: 3 });
});

test('evaluateCalibration: zero samples yields a complete empty report', () => {
  const r = evaluateCalibration({});
  assert.equal(r.samples, 0);
  assert.equal(r.detection.top.count, 0);
  assert.equal(r.stage1Agreement.agreementRate, null);
  assert.equal(r.observationCoverage['stage2-top-position'].coverageRate, null);
});

test('validateManifest skips entries without a videoId and rejects non-objects', () => {
  const { samples, warnings } = validateManifest({ samples: [{ videoId: 'x' }, { label: 'no id' }, null] });
  assert.equal(samples.length, 1);
  assert.equal(warnings.length, 2);
  assert.throws(() => validateManifest([1, 2]), /对象/);
  assert.throws(() => validateManifest({ samples: {} }), /数组/);
});

test('loadCalibrationData tolerates databases missing the newer tables', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swing-cal-'));
  const dbPath = path.join(dir, 'studio.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE videos(id TEXT PRIMARY KEY, user_id TEXT, source_start REAL, analysis TEXT);
    CREATE TABLE detection_reports(id TEXT PRIMARY KEY, user_id TEXT, video_id TEXT, source TEXT, status TEXT, candidate_index INTEGER, top_at REAL, impact_proxy_at REAL, created_at TEXT);`);
  db.prepare('INSERT INTO videos VALUES(?,?,?,?)').run('v1', 'u1', 6.0, JSON.stringify({ markers: { settledAt: 0.17 }, metrics: { freezeDuration: 0.83 } }));
  db.prepare('INSERT INTO detection_reports VALUES(?,?,?,?,?,?,?,?,?)').run('r1', 'u1', 'v1', 'auto', 'saved', 0, 7.42, 7.6, '2026-01-01T00:00:00Z');
  db.close();
  const data = loadCalibrationData(dbPath);
  assert.equal(data.detectionReports.length, 1);
  assert.deepEqual(data.focusAttempts, []);
  assert.deepEqual(data.stageObservations, []);
  const r = evaluateCalibration({ samples: [SAMPLES[0]], ...data });
  assert.equal(r.detection.top.medianAbs, 0.12);
  assert.equal(r.freeze.settled.medianAbs, 0.1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CLI: empty manifest against a real database exits 0 and says no samples', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swing-cal-cli-'));
  const dbPath = path.join(dir, 'studio.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('CREATE TABLE videos(id TEXT PRIMARY KEY, user_id TEXT, source_start REAL, analysis TEXT);');
  db.close();
  const manifestPath = path.join(dir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify({ version: 1, samples: [] }));
  const outPath = path.join(dir, 'report.json');
  const stdout = execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'calibration-eval.cjs'),
    '--manifest', manifestPath, '--db', dbPath, '--out', outPath], { encoding: 'utf8' });
  assert.match(stdout, /无样本/);
  const report = JSON.parse(fs.readFileSync(outPath, 'utf8'));
  assert.equal(report.samples, 0);
  assert.ok(report.meta.generatedAt);
  fs.rmSync(dir, { recursive: true, force: true });
});
