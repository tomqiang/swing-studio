// Focus stage rules (Task 4). Pure functions over plain objects so the same
// code runs in the renderer and in Node tests.
//
// Stage 1 is the ONLY focus stage. It trains one thing: the waist-height
// takeaway check. The system locates a waist-height keyframe for the user to
// look at, but the clubhead/clubface judgement itself is a manual
// confirmation (source: 'manual_confirm') — pose keypoints are wrists, not
// the club, and this module never pretends otherwise.
//
// Verdict discipline:
// - A verdict is PASS / FAIL / UNCERTAIN, always paired with a reason code.
// - Preconditions (down-the-line angle, confirmed markers, a real-time or
//   slow-motion-corrected time baseline with enough frames to see the
//   waist-height moment) gate everything: when one fails, the verdict is
//   UNCERTAIN no matter what the user selected in the form.
// - Not performing the pause check is UNCERTAIN + CHECK_NOT_PERFORMED: a
//   missing check is neither a pass nor a swing fault.
// - Once a stage is cleared it is NEVER re-locked. A later failed session
//   only raises a regression flag for the summary.
export const FOCUS_STAGE_VERSION = 'focus-stage-1';
export const STAGE1_ID = 'stage1-waist-takeaway';
export const STAGE1_CONFIG = Object.freeze({
  id: STAGE1_ID,
  name: '腰高引杆检查',
  ruleVersion: FOCUS_STAGE_VERSION,
  requiredAngle: 'dtl',
  // The waist-height frame must come from a time baseline that maps to real
  // seconds; media_time_only / insufficient baselines cannot support it.
  allowedTimingQualities: ['real_time', 'slow_motion_corrected'],
  // Below this capture rate the waist-height moment is a blur, not a frame.
  minSourceFps: 30,
  sessionAttempts: 3,
  sessionPassCount: 2,
  sessionsToClear: 2,
});
export const FOCUS_VERDICTS = ['PASS', 'FAIL', 'UNCERTAIN'];
export const FOCUS_REASONS = ['OK', 'CLUBHEAD_INSIDE', 'CLUBFACE_SKY', 'CHECK_NOT_PERFORMED', 'KEYFRAME_UNCLEAR', 'WRONG_ANGLE', 'FPS_OR_TIMEBASE_INSUFFICIENT', 'MARKERS_UNCONFIRMED'];
// Manual confirmation vocabularies. check_performed answers "did you pause
// and check at waist height"; position_result answers what the keyframe
// showed. The two failure kinds stay separate so CLUBHEAD_INSIDE and
// CLUBFACE_SKY remain distinguishable in the stored evidence.
export const CHECK_PERFORMED_VALUES = ['done', 'not_done', 'unclear'];
export const POSITION_RESULTS = ['outside_ok', 'clubhead_inside', 'clubface_sky', 'unclear'];
export const ATTEMPT_SOURCE = 'manual_confirm';

// Derive the verdict for one swing from its preconditions and the user's
// two-step manual confirmation. Pure: same input, same verdict, forever.
export function deriveVerdict(input = {}, config = STAGE1_CONFIG) {
  const uncertain = reason => ({ verdict: 'UNCERTAIN', reason });
  if (input.angle !== config.requiredAngle) return uncertain('WRONG_ANGLE');
  if (!input.markersConfirmed) return uncertain('MARKERS_UNCONFIRMED');
  const fps = input.sourceFps == null ? NaN : Number(input.sourceFps); // unknown fps is not evidence; a known low fps is
  if (!config.allowedTimingQualities.includes(input.timingQuality) || (Number.isFinite(fps) && fps < config.minSourceFps)) {
    return uncertain('FPS_OR_TIMEBASE_INSUFFICIENT');
  }
  if (input.checkPerformed === 'not_done') return uncertain('CHECK_NOT_PERFORMED');
  if (input.checkPerformed !== 'done') return uncertain('KEYFRAME_UNCLEAR');
  if (input.positionResult === 'clubhead_inside') return { verdict: 'FAIL', reason: 'CLUBHEAD_INSIDE' };
  if (input.positionResult === 'clubface_sky') return { verdict: 'FAIL', reason: 'CLUBFACE_SKY' };
  if (input.positionResult !== 'outside_ok') return uncertain('KEYFRAME_UNCLEAR');
  return { verdict: 'PASS', reason: 'OK' };
}

// The attempts that count for a session: per video, the latest record that
// has not been superseded. A correction never rewrites history — it appends
// a new attempt whose supersedes_attempt_id points at the old one, and only
// the new one counts.
export function latestAttempts(attempts = []) {
  const superseded = new Set(attempts.map(a => a?.supersedes_attempt_id).filter(Boolean));
  const byVideo = new Map();
  for (const attempt of attempts) {
    if (!attempt || superseded.has(attempt.id)) continue;
    const prev = byVideo.get(attempt.video_id);
    if (!prev || String(attempt.created_at ?? '') >= String(prev.created_at ?? '')) byVideo.set(attempt.video_id, attempt);
  }
  // Stable sort by created_at only: for equal timestamps the incoming order
  // (insertion order from the store) decides, never the random UUID, so that
  // "latest attempt" and session counting are deterministic.
  return [...byVideo.values()].sort((a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')));
}

// A session is evaluated on its first `sessionAttempts` counted swings, in
// the order their latest attempts were recorded. Fewer than that leaves the
// session open and changes nothing. PASS >= sessionPassCount passes — an
// UNCERTAIN swing is a counted swing that is not a pass (PASS/PASS/UNCERTAIN
// passes; PASS/FAIL/UNCERTAIN does not).
export function evaluateSession(attempts = [], config = STAGE1_CONFIG) {
  const counted = latestAttempts(attempts).slice(0, config.sessionAttempts);
  const passes = counted.filter(a => a.verdict === 'PASS').length;
  if (counted.length < config.sessionAttempts) {
    return { status: 'open', counted: counted.length, passes, verdicts: counted.map(a => a.verdict) };
  }
  return { status: passes >= config.sessionPassCount ? 'passed' : 'failed', counted: counted.length, passes, verdicts: counted.map(a => a.verdict) };
}

export function initialStageState(config = STAGE1_CONFIG) {
  return { stage_id: config.id, rule_version: config.ruleVersion, status: 'active', consecutive_passed_sessions: 0, regression_flag: 0, last_session_id: null };
}

// Advance a stage state with one closed session's result. Mirrors the
// transactional logic in store.cjs (closePracticeSession); the two are
// pinned to identical scenarios by tests on both sides.
// - active + passed: streak + 1; reaching sessionsToClear clears the stage.
// - active + failed: streak resets to 0.
// - cleared + anything: status stays 'cleared' forever; a failed session
//   raises the (sticky) regression flag, a passed one changes nothing else.
export function advanceStage(state, sessionStatus, config = STAGE1_CONFIG) {
  const next = { ...(state || initialStageState(config)) };
  if (sessionStatus !== 'passed' && sessionStatus !== 'failed') return next;
  if (next.status === 'cleared') {
    if (sessionStatus === 'failed') next.regression_flag = 1;
    return next;
  }
  if (sessionStatus === 'passed') {
    next.consecutive_passed_sessions = (next.consecutive_passed_sessions || 0) + 1;
    if (next.consecutive_passed_sessions >= config.sessionsToClear) next.status = 'cleared';
  } else {
    next.consecutive_passed_sessions = 0;
  }
  return next;
}
