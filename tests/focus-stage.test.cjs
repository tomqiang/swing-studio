const { test } = require('node:test');
const assert = require('node:assert/strict');

const loadStage = () => import('../renderer/focus-stage.mjs');
const loadAnalysis = () => import('../renderer/analysis.mjs');

const eligible = { angle: 'dtl', markersConfirmed: true, timingQuality: 'real_time', sourceFps: 60, checkPerformed: 'done', positionResult: 'outside_ok' };
const attempt = (id, video, verdict, t, supersedes = null) => ({ id, video_id: video, verdict, reason_code: 'OK', supersedes_attempt_id: supersedes, created_at: t });

test('verdict: eligible preconditions plus both confirmations pass', async () => {
  const { deriveVerdict } = await loadStage();
  assert.deepEqual(deriveVerdict(eligible), { verdict: 'PASS', reason: 'OK' });
  assert.deepEqual(deriveVerdict({ ...eligible, timingQuality: 'slow_motion_corrected' }), { verdict: 'PASS', reason: 'OK' });
  // Unknown source fps is not invented evidence against the user: a
  // user-confirmed real-time basis still passes the gate.
  assert.deepEqual(deriveVerdict({ ...eligible, sourceFps: null }), { verdict: 'PASS', reason: 'OK' });
});

test('verdict: every failed precondition forces UNCERTAIN with its own reason, whatever the form says', async () => {
  const { deriveVerdict } = await loadStage();
  // Even with both form answers set to "pass", none of these may save a PASS.
  assert.deepEqual(deriveVerdict({ ...eligible, angle: 'side' }), { verdict: 'UNCERTAIN', reason: 'WRONG_ANGLE' });
  assert.deepEqual(deriveVerdict({ ...eligible, angle: 'face' }), { verdict: 'UNCERTAIN', reason: 'WRONG_ANGLE' });
  assert.deepEqual(deriveVerdict({ ...eligible, angle: 'unknown' }), { verdict: 'UNCERTAIN', reason: 'WRONG_ANGLE' });
  assert.deepEqual(deriveVerdict({ ...eligible, markersConfirmed: false }), { verdict: 'UNCERTAIN', reason: 'MARKERS_UNCONFIRMED' });
  assert.deepEqual(deriveVerdict({ ...eligible, timingQuality: 'media_time_only' }), { verdict: 'UNCERTAIN', reason: 'FPS_OR_TIMEBASE_INSUFFICIENT' });
  assert.deepEqual(deriveVerdict({ ...eligible, timingQuality: 'insufficient' }), { verdict: 'UNCERTAIN', reason: 'FPS_OR_TIMEBASE_INSUFFICIENT' });
  assert.deepEqual(deriveVerdict({ ...eligible, timingQuality: null }), { verdict: 'UNCERTAIN', reason: 'FPS_OR_TIMEBASE_INSUFFICIENT' });
  assert.deepEqual(deriveVerdict({ ...eligible, sourceFps: 24 }), { verdict: 'UNCERTAIN', reason: 'FPS_OR_TIMEBASE_INSUFFICIENT' });
});

test('verdict: a missing pause check is UNCERTAIN + CHECK_NOT_PERFORMED, never PASS and never FAIL', async () => {
  const { deriveVerdict } = await loadStage();
  assert.deepEqual(deriveVerdict({ ...eligible, checkPerformed: 'not_done' }), { verdict: 'UNCERTAIN', reason: 'CHECK_NOT_PERFORMED' });
  assert.deepEqual(deriveVerdict({ ...eligible, checkPerformed: 'not_done', positionResult: 'clubface_sky' }), { verdict: 'UNCERTAIN', reason: 'CHECK_NOT_PERFORMED' });
  assert.deepEqual(deriveVerdict({ ...eligible, checkPerformed: 'unclear' }), { verdict: 'UNCERTAIN', reason: 'KEYFRAME_UNCLEAR' });
  assert.deepEqual(deriveVerdict({ ...eligible, checkPerformed: null }), { verdict: 'UNCERTAIN', reason: 'KEYFRAME_UNCLEAR' });
});

test('verdict: the two position failures stay distinguishable; an unclear keyframe is UNCERTAIN', async () => {
  const { deriveVerdict } = await loadStage();
  assert.deepEqual(deriveVerdict({ ...eligible, positionResult: 'clubhead_inside' }), { verdict: 'FAIL', reason: 'CLUBHEAD_INSIDE' });
  assert.deepEqual(deriveVerdict({ ...eligible, positionResult: 'clubface_sky' }), { verdict: 'FAIL', reason: 'CLUBFACE_SKY' });
  assert.deepEqual(deriveVerdict({ ...eligible, positionResult: 'unclear' }), { verdict: 'UNCERTAIN', reason: 'KEYFRAME_UNCLEAR' });
  assert.deepEqual(deriveVerdict({ ...eligible, positionResult: null }), { verdict: 'UNCERTAIN', reason: 'KEYFRAME_UNCLEAR' });
});

test('session evaluation: 3 counted swings, at least 2 PASS; UNCERTAIN counts but does not pass', async () => {
  const { evaluateSession } = await loadStage();
  const T = n => `2026-10-10T00:00:0${n}.000Z`;
  assert.equal(evaluateSession([attempt('1', 'a', 'PASS', T(1)), attempt('2', 'b', 'PASS', T(2)), attempt('3', 'c', 'UNCERTAIN', T(3))]).status, 'passed');
  assert.equal(evaluateSession([attempt('1', 'a', 'PASS', T(1)), attempt('2', 'b', 'FAIL', T(2)), attempt('3', 'c', 'FAIL', T(3))]).status, 'failed');
  assert.equal(evaluateSession([attempt('1', 'a', 'PASS', T(1)), attempt('2', 'b', 'FAIL', T(2)), attempt('3', 'c', 'UNCERTAIN', T(3))]).status, 'failed');
  const open = evaluateSession([attempt('1', 'a', 'PASS', T(1)), attempt('2', 'b', 'PASS', T(2))]);
  assert.equal(open.status, 'open'); assert.equal(open.counted, 2);
  // Only the first three counted swings are evaluated.
  const four = evaluateSession([attempt('1', 'a', 'FAIL', T(1)), attempt('2', 'b', 'FAIL', T(2)), attempt('3', 'c', 'PASS', T(3)), attempt('4', 'd', 'PASS', T(4))]);
  assert.equal(four.status, 'failed'); assert.equal(four.counted, 3);
});

test('session evaluation: a superseding correction replaces the old verdict, the old record stays', async () => {
  const { evaluateSession, latestAttempts } = await loadStage();
  const T = n => `2026-10-10T00:00:0${n}.000Z`;
  const attempts = [
    attempt('1', 'a', 'FAIL', T(1)),
    attempt('2', 'a', 'PASS', T(4), '1'),
    attempt('3', 'b', 'PASS', T(2)),
    attempt('4', 'c', 'PASS', T(3)),
  ];
  const latest = latestAttempts(attempts);
  assert.equal(latest.length, 3);
  assert.equal(latest.find(a => a.video_id === 'a').verdict, 'PASS');
  const result = evaluateSession(attempts);
  assert.equal(result.status, 'passed'); assert.deepEqual(result.verdicts, ['PASS', 'PASS', 'PASS']);
});

test('stage advance: two consecutive passed sessions clear; a failure resets the streak', async () => {
  const { advanceStage, initialStageState } = await loadStage();
  let s = initialStageState();
  s = advanceStage(s, 'passed'); assert.equal(s.status, 'active'); assert.equal(s.consecutive_passed_sessions, 1);
  s = advanceStage(s, 'failed'); assert.equal(s.consecutive_passed_sessions, 0); assert.equal(s.status, 'active');
  s = advanceStage(s, 'passed'); s = advanceStage(s, 'passed');
  assert.equal(s.status, 'cleared'); assert.equal(s.consecutive_passed_sessions, 2);
  // An unfinished session result changes nothing.
  assert.deepEqual(advanceStage(s, 'open'), s);
});

test('stage advance: cleared is never re-locked; a later failure only raises the regression flag', async () => {
  const { advanceStage, initialStageState } = await loadStage();
  let s = initialStageState();
  s = advanceStage(advanceStage(s, 'passed'), 'passed');
  assert.equal(s.status, 'cleared');
  s = advanceStage(s, 'passed');
  assert.equal(s.status, 'cleared'); assert.equal(s.regression_flag, 0);
  s = advanceStage(s, 'failed');
  assert.equal(s.status, 'cleared'); assert.equal(s.regression_flag, 1);
  s = advanceStage(s, 'passed');
  assert.equal(s.status, 'cleared'); assert.equal(s.regression_flag, 1); // sticky: the regression happened
});

// Synthetic frames for the keyframe locator: hips at y=.55, shoulders at
// y=.36, lead wrist hanging at y=.62 at address and rising to y=.30 at top
// while travelling sideways.
function swingFrames(wristTopY = .30) {
  const frames = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 30;
    const k = Math.min(1, Math.max(0, (t - .5) / 1)); // address .5 -> top 1.5
    const p = Array.from({ length: 33 }, () => ({ x: .5, y: .4, visibility: 1 }));
    p[11] = { x: .44, y: .36, visibility: 1 }; p[12] = { x: .56, y: .36, visibility: 1 };
    p[23] = { x: .47, y: .55, visibility: 1 }; p[24] = { x: .53, y: .55, visibility: 1 };
    p[15] = { x: .45 + .25 * k, y: .62 + (wristTopY - .62) * k, visibility: 1 };
    p[16] = { x: .5, y: .6, visibility: .1 };
    frames.push({ t: +t.toFixed(4), p, poseCount: 1 });
  }
  return frames;
}

test('keyframe: first wrist-at-hip-height moment between address and top', async () => {
  const { findWaistKeyframe, KEYFRAME_METHOD } = await loadAnalysis();
  const found = findWaistKeyframe(swingFrames(), { address: .5, top: 1.5, impact: 1.8, confirmed: true });
  assert.equal(found.reason, null);
  assert.equal(found.method, KEYFRAME_METHOD);
  assert.equal(found.wrist, 15);
  assert.ok(found.keyframeTime > .55 && found.keyframeTime < 1.1, `keyframe at ${found.keyframeTime}`);
});

test('keyframe: missing markers or a wrist that never rises give no frame and an honest reason', async () => {
  const { findWaistKeyframe } = await loadAnalysis();
  assert.equal(findWaistKeyframe(swingFrames(), null).keyframeTime, null);
  assert.equal(findWaistKeyframe(swingFrames(), null).reason, 'NO_MARKERS');
  assert.equal(findWaistKeyframe(swingFrames(), { address: 1.5, top: .5 }).reason, 'NO_MARKERS');
  const flat = findWaistKeyframe(swingFrames(.62), { address: .5, top: 1.5, impact: 1.8, confirmed: true });
  assert.equal(flat.keyframeTime, null);
  assert.equal(flat.reason, 'KEYFRAME_UNCLEAR');
  assert.equal(findWaistKeyframe([], { address: .5, top: 1.5 }).reason, 'INSUFFICIENT_FRAMES');
});
