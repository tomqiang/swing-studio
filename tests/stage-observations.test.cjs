const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../store.cjs');

const loadObs = () => import('../renderer/stage-observations.mjs');
const ASPECT = 16 / 9;
const MARKERS = { address: .5, top: 1.5, impact: 1.95, confirmed: true };

// Synthetic 30 fps swing, parameterized by the faults under test.
// Torso: shoulders y=.36, hips y=.55 (torso length .19), hip centre x=.50.
// Wrist 15 path (control points, linearly interpolated):
//   address (.45,.62) -> waist height on the way up at x=upX -> top
//   -> waist height on the way down at x=downX -> impact -> finish hold.
// Trail (right) knee: flexed at the top by default, straight when
// kneeTop='locked'. finishDrift shifts the whole body sideways after
// impact; endTime truncates the clip.
function buildSwing(opts = {}) {
  const {
    topWrist = { x: .78, y: .30 }, kneeTop = 'flexed',
    upX = .62, downX = .55, finishDrift = 0, endTime = 3.2,
    hideWristsAtTop = false, hideKneeAtTop = false, noDescent = false, multiPerson = false,
  } = opts;
  const wristPath = [
    [0, .45, .62], [.5, .45, .62], [.75, upX, .62], [1.1, upX, .40], [1.5, topWrist.x, topWrist.y],
    ...(noDescent
      ? [[1.62, downX, .30], [1.95, downX, .30], [2.05, .46, .58]]
      : [[1.62, downX, .30], [1.85, downX, .62], [2.05, .46, .58]]),
    [2.4, .38, .34], [3.2, .38, .34],
  ];
  const at = (points, t) => {
    for (let i = 1; i < points.length; i++) {
      if (t <= points[i][0]) {
        const [t0, x0, y0] = points[i - 1], [t1, x1, y1] = points[i];
        const k = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
        return { x: x0 + (x1 - x0) * k, y: y0 + (y1 - y0) * k };
      }
    }
    const last = points.at(-1); return { x: last[1], y: last[2] };
  };
  const kneeTopOffset = kneeTop === 'locked' ? { kx: .015, ky: .20, sx: .015, sy: .20 } : { kx: .060, ky: .20, sx: -.030, sy: .20 };
  const frames = [];
  for (let i = 0; i / 30 <= endTime + 1e-9; i++) {
    const t = +(i / 30).toFixed(4);
    const drift = finishDrift * Math.min(1, Math.max(0, (t - 1.95) / 1));
    const s = t < .5 ? 0 : t < 1.5 ? (t - .5) / 1 : t < 1.95 ? 1 - .15 * (t - 1.5) / .45 : .6; // backswing progress
    const lerp = (a, b) => a + (b - a) * s;
    const w = at(wristPath, t);
    const p = Array.from({ length: 33 }, () => ({ x: .5, y: .4, visibility: 1 }));
    p[0] = { x: .50 + drift, y: .28, visibility: 1 };
    p[7] = { x: .455 + drift, y: .295, visibility: 1 }; p[8] = { x: .545 + drift, y: .295, visibility: 1 };
    p[11] = { x: .44 + drift, y: .36, visibility: 1 }; p[12] = { x: .56 + drift, y: .36, visibility: 1 };
    p[23] = { x: .47 + drift, y: .55, visibility: 1 }; p[24] = { x: .53 + drift, y: .55, visibility: 1 };
    p[15] = { ...w, visibility: hideWristsAtTop && t >= 1.35 && t <= 1.65 ? .1 : 1 };
    p[16] = { x: w.x + .03, y: w.y + .02, visibility: p[15].visibility };
    p[25] = { x: p[23].x + .03, y: .75, visibility: 1 }; p[27] = { x: p[25].x - .015, y: .95, visibility: 1 };
    p[26] = { x: p[24].x + lerp(.040, kneeTopOffset.kx), y: .55 + lerp(.20, kneeTopOffset.ky), visibility: hideKneeAtTop && t >= 1.3 && t <= 1.7 ? .1 : 1 };
    p[28] = { x: p[26].x + lerp(-.020, kneeTopOffset.sx), y: p[26].y + lerp(.20, kneeTopOffset.sy), visibility: p[26].visibility };
    frames.push({ t, p, poseCount: multiPerson ? 2 : 1 });
  }
  return frames;
}
const noVerdict = r => { assert.equal(r.verdict, null); assert.equal(r.mode, 'observation'); assert.ok(!/"PASS"|"FAIL"/.test(JSON.stringify(r)), 'observation result must not contain verdict vocabulary'); };

test('observation configs: provisional calibration, candidate thresholds labelled, focus stays Stage 1', async () => {
  const m = await loadObs();
  assert.equal(m.MIN_CALIBRATION_SAMPLES, 20);
  for (const config of m.OBSERVATION_STAGES) {
    assert.equal(config.mode, 'observation');
    assert.equal(config.calibration.status, 'provisional');
    assert.equal(config.calibration.minSamples, 20);
    assert.equal(config.candidateThresholds.status, 'provisional');
  }
  // Stage 1 holds the focus until cleared; with provisional calibration
  // everywhere, clearing Stage 1 promotes nothing yet.
  assert.equal(m.currentFocusStageId({}), 'stage1-waist-takeaway');
  assert.equal(m.currentFocusStageId({ 'stage1-waist-takeaway': { status: 'active' } }), 'stage1-waist-takeaway');
  assert.equal(m.currentFocusStageId({ 'stage1-waist-takeaway': { status: 'cleared' } }), null);
});

test('stage 2: hands far from the head and a flexed trail knee at the top', async () => {
  const { measureTopPosition } = await loadObs();
  const r = measureTopPosition(buildSwing(), MARKERS, ASPECT, { angle: 'dtl' });
  noVerdict(r);
  assert.equal(r.status, 'measured');
  assert.ok(r.measures.handsToHeadDistance.value > 1.0, `hands-head ${r.measures.handsToHeadDistance.value}`);
  assert.ok(r.measures.trailKneeAngle.value > 120 && r.measures.trailKneeAngle.value < 160, `knee ${r.measures.trailKneeAngle.value}`);
  assert.equal(r.measures.trailKneeAngle.side, 'right');
});

test('stage 2: hands up by the ear and a locked trail knee read as extreme values (still no verdict)', async () => {
  const { measureTopPosition } = await loadObs();
  const wide = measureTopPosition(buildSwing(), MARKERS, ASPECT, { angle: 'dtl' });
  const narrow = measureTopPosition(buildSwing({ topWrist: { x: .56, y: .29 }, kneeTop: 'locked' }), MARKERS, ASPECT, { angle: 'dtl' });
  noVerdict(narrow);
  assert.equal(narrow.status, 'measured');
  assert.ok(narrow.measures.handsToHeadDistance.value < 0.6, `hands-head ${narrow.measures.handsToHeadDistance.value}`);
  assert.ok(narrow.measures.handsToHeadDistance.value < wide.measures.handsToHeadDistance.value / 3);
  assert.ok(narrow.measures.trailKneeAngle.value > 170, `knee ${narrow.measures.trailKneeAngle.value}`);
});

test('stage 2: front view limits only the knee; hidden wrists make only the hands unmeasurable', async () => {
  const { measureTopPosition } = await loadObs();
  const face = measureTopPosition(buildSwing(), MARKERS, ASPECT, { angle: 'face' });
  assert.equal(face.status, 'measured');
  assert.ok(Number.isFinite(face.measures.handsToHeadDistance.value));
  assert.equal(face.measures.trailKneeAngle.value, null);
  assert.equal(face.measures.trailKneeAngle.reason, 'ANGLE_LIMITED');
  const hidden = measureTopPosition(buildSwing({ hideWristsAtTop: true }), MARKERS, ASPECT, { angle: 'dtl' });
  assert.equal(hidden.measures.handsToHeadDistance.value, null);
  assert.equal(hidden.measures.handsToHeadDistance.reason, 'INSUFFICIENT_KEYPOINTS');
  assert.ok(Number.isFinite(hidden.measures.trailKneeAngle.value));
  const hiddenKnee = measureTopPosition(buildSwing({ hideKneeAtTop: true }), MARKERS, ASPECT, { angle: 'dtl' });
  assert.equal(hiddenKnee.measures.trailKneeAngle.reason, 'INSUFFICIENT_KEYPOINTS');
  const both = measureTopPosition(buildSwing({ hideWristsAtTop: true }), MARKERS, ASPECT, { angle: 'face' });
  assert.equal(both.status, 'unmeasurable');
  noVerdict(both);
});

test('stage 2: preconditions — wrong angle, unconfirmed or missing markers, multiple people', async () => {
  const { measureTopPosition } = await loadObs();
  assert.equal(measureTopPosition(buildSwing(), MARKERS, ASPECT, { angle: 'other' }).reason, 'WRONG_ANGLE');
  assert.equal(measureTopPosition(buildSwing(), MARKERS, ASPECT, { angle: 'unknown' }).status, 'unmeasurable');
  assert.equal(measureTopPosition(buildSwing(), { ...MARKERS, confirmed: false }, ASPECT, { angle: 'dtl' }).reason, 'MARKERS_UNCONFIRMED');
  assert.equal(measureTopPosition(buildSwing(), null, ASPECT, { angle: 'dtl' }).reason, 'NO_MARKERS');
  assert.equal(measureTopPosition(buildSwing({ multiPerson: true }), MARKERS, ASPECT, { angle: 'dtl' }).reason, 'INSUFFICIENT_KEYPOINTS');
});

test('stage 3: hand-path proxy separates a closer downswing path from a farther one', async () => {
  const { measureDownswingProxy, STAGE3_CONFIG } = await loadObs();
  assert.match(STAGE3_CONFIG.method, /proxy/);
  const closer = measureDownswingProxy(buildSwing({ downX: .55 }), MARKERS, ASPECT, { angle: 'dtl' });
  noVerdict(closer);
  assert.equal(closer.status, 'measured');
  assert.ok(closer.measures.handPathDelta.value < -0.3, `delta ${closer.measures.handPathDelta.value}`);
  assert.ok(Number.isFinite(closer.measures.upCrossBodyDistance.value) && Number.isFinite(closer.measures.downCrossBodyDistance.value));
  assert.ok(closer.details.downCrossTime > MARKERS.top && closer.details.upCrossTime < MARKERS.top);
  const farther = measureDownswingProxy(buildSwing({ downX: .72 }), MARKERS, ASPECT, { angle: 'dtl' });
  assert.ok(farther.measures.handPathDelta.value > 0.3, `delta ${farther.measures.handPathDelta.value}`);
});

test('stage 3: preconditions and a downswing that never returns to waist height', async () => {
  const { measureDownswingProxy } = await loadObs();
  assert.equal(measureDownswingProxy(buildSwing(), MARKERS, ASPECT, { angle: 'face' }).reason, 'WRONG_ANGLE');
  assert.equal(measureDownswingProxy(buildSwing(), { ...MARKERS, confirmed: false }, ASPECT, { angle: 'dtl' }).reason, 'MARKERS_UNCONFIRMED');
  assert.equal(measureDownswingProxy(buildSwing(), null, ASPECT, { angle: 'dtl' }).reason, 'NO_MARKERS');
  const stuck = measureDownswingProxy(buildSwing({ noDescent: true }), MARKERS, ASPECT, { angle: 'dtl' });
  assert.equal(stuck.status, 'unmeasurable');
  assert.equal(stuck.measures.handPathDelta.reason, 'CROSSING_NOT_FOUND');
  noVerdict(stuck);
});

test('stage 4: a still finish vs a drifting finish; a clip ending at impact shows no finish', async () => {
  const { measureFinishStability } = await loadObs();
  const still = measureFinishStability(buildSwing(), MARKERS, ASPECT, { angle: 'face' });
  noVerdict(still);
  assert.equal(still.status, 'measured');
  assert.ok(still.measures.centreDrift.value < .05, `drift ${still.measures.centreDrift.value}`);
  assert.ok(still.measures.centrePath.value < .1, `path ${still.measures.centrePath.value}`);
  const drift = measureFinishStability(buildSwing({ finishDrift: .12 }), MARKERS, ASPECT, { angle: 'dtl' });
  assert.ok(drift.measures.centreDrift.value > .8, `drift ${drift.measures.centreDrift.value}`);
  assert.ok(drift.measures.centrePath.value > .8, `path ${drift.measures.centrePath.value}`);
  const short = measureFinishStability(buildSwing({ endTime: 2.2 }), MARKERS, ASPECT, { angle: 'face' });
  assert.equal(short.status, 'unmeasurable');
  assert.equal(short.measures.centreDrift.reason, 'INSUFFICIENT_FRAMES');
  assert.equal(measureFinishStability(buildSwing(), { ...MARKERS, confirmed: false }, ASPECT, { angle: 'face' }).reason, 'MARKERS_UNCONFIRMED');
  assert.equal(measureFinishStability(buildSwing(), MARKERS, ASPECT, { angle: 'unknown' }).reason, 'WRONG_ANGLE');
});

test('summarizeObservations: latest record per swing, finite values only', async () => {
  const { summarizeObservations, STAGE2_ID } = await loadObs();
  const rec = (video, t, value, status = 'measured') => ({ id: `${video}-${t}`, video_id: video, stage_id: STAGE2_ID, status, created_at: t, values: { handsToHeadDistance: { value, unit: 'torso' } } });
  const summary = summarizeObservations([
    rec('a', '2026-10-01T00:00:00Z', 2.0),
    rec('a', '2026-10-02T00:00:00Z', 1.0), // re-measurement of the same swing wins
    rec('b', '2026-10-01T00:00:00Z', 3.0),
    rec('c', '2026-10-01T00:00:00Z', null, 'unmeasurable'),
    { id: 'x', video_id: 'z', stage_id: 'stage3-downswing-path', status: 'measured', created_at: '2026-10-01T00:00:00Z', values: { handsToHeadDistance: { value: 9 } } },
  ], STAGE2_ID);
  assert.equal(summary.swings, 3);
  assert.equal(summary.measured, 2);
  assert.deepEqual(summary.measures.handsToHeadDistance, { count: 2, median: 2, min: 1, max: 3 });
});

test('store: stage observations persist reproducibly, reject verdicts, stay out of the focus machinery', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swing-obs-'));
  let store = new Store(dir);
  try {
    const alice = store.profiles()[0], bob = store.profiles()[1];
    const v1 = store.save(Buffer.from('obs-1'), '.mp4', { angle: 'dtl' });
    const payload = {
      stageId: 'stage2-top-position', method: 'top-hands-head-knee-1', videoId: v1,
      status: 'measured', reason: null,
      values: { handsToHeadDistance: { value: 1.83, unit: 'torso' }, trailKneeAngle: { value: 137.2, unit: 'deg' } },
      details: { trailSide: 'right' }, markers: { address: .5, top: 1.5, impact: 1.95 },
      analysisVersion: '0.1.0', angle: 'dtl',
    };
    const saved = store.saveStageObservation(payload);
    assert.equal(saved.values.handsToHeadDistance.value, 1.83);
    assert.deepEqual(saved.markers, { address: .5, top: 1.5, impact: 1.95 });
    assert.equal(saved.analysis_version, '0.1.0');
    // An unmeasurable record must carry its reason.
    const un = store.saveStageObservation({ ...payload, status: 'unmeasurable', reason: 'CROSSING_NOT_FOUND', stageId: 'stage3-downswing-path', method: 'downswing-handpath-proxy-1', values: { handPathDelta: { value: null, unit: 'torso', reason: 'CROSSING_NOT_FOUND' } } });
    assert.equal(un.reason_code, 'CROSSING_NOT_FOUND');
    // Rejections: any verdict, a focus stage id, an unknown stage, an
    // unmeasurable record without a reason, a "measured" record with no
    // value, and Stage 1's attempt machinery refuses observation stages.
    assert.throws(() => store.saveStageObservation({ ...payload, verdict: 'PASS' }), /不接受任何判定/);
    assert.throws(() => store.saveStageObservation({ ...payload, verdict: 'FAIL' }), /不接受任何判定/);
    assert.throws(() => store.saveStageObservation({ ...payload, stageId: 'stage1-waist-takeaway' }), /未知的观察阶段/);
    assert.throws(() => store.saveStageObservation({ ...payload, stageId: 'stage-9' }), /未知的观察阶段/);
    assert.throws(() => store.saveStageObservation({ ...payload, status: 'unmeasurable', reason: null }), /必须说明原因/);
    assert.throws(() => store.saveStageObservation({ ...payload, values: { handsToHeadDistance: { value: null } } }), /至少要有一个数值/);
    const session = store.createPracticeSession();
    assert.throws(() => store.addFocusAttempt({ sessionId: session.id, videoId: v1, stageId: 'stage2-top-position', verdict: 'PASS', reasonCode: 'OK' }), /未知的焦点阶段/);
    // Users are isolated.
    store.selectProfile(bob.id);
    assert.deepEqual(store.stageObservations('stage2-top-position'), []);
    assert.throws(() => store.saveStageObservation(payload), /找不到/);
    store.selectProfile(alice.id);
    assert.equal(store.stageObservations('stage2-top-position').length, 1);
    // Deleting the video keeps the observation as calibration evidence,
    // unlinked (same treatment as focus attempts / detection reports).
    store.delete(v1);
    const kept = store.stageObservations('stage2-top-position');
    assert.equal(kept.length, 1); assert.equal(kept[0].video_id, null);
    store.close(); store = new Store(dir);
    assert.equal(store.stageObservations('stage2-top-position').length, 1);
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('store: a legacy database without the observations table migrates empty, fabricating nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swing-obs-legacy-'));
  let store = new Store(dir);
  try {
    store.save(Buffer.from('legacy'), '.mp4', { angle: 'dtl' });
    store.close();
    const { DatabaseSync } = require('node:sqlite');
    const raw = new DatabaseSync(path.join(dir, 'studio.sqlite'));
    raw.exec('DROP TABLE stage_observations'); raw.close();
    store = new Store(dir);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM stage_observations').get().n, 0);
    assert.deepEqual(store.stageObservations('stage4-finish-stability'), []);
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
