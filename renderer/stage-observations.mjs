// Observation stages (roadmap segment 2): Stage 2 (top position), Stage 3
// (downswing hand-path proxy) and Stage 4 (finish stability). Pure
// functions over plain objects, same style as analysis.mjs / focus-stage.mjs,
// so the same code runs in the renderer and in Node tests.
//
// OBSERVATION MODE — the discipline that defines this module:
// - These stages ONLY measure. A measurement result carries values and a
//   status ('measured' / 'unmeasurable' + reason code); it NEVER carries a
//   PASS / FAIL verdict. The `verdict` field is pinned to null and tests
//   assert no verdict vocabulary leaks into any result.
// - Every stage config is calibration: 'provisional' with a minimum number
//   of calibrated swings (MIN_CALIBRATION_SAMPLES) required before judging
//   may be enabled per stage. Candidate thresholds exist in the configs for
//   later calibration work only; they are labelled provisional, are not
//   applied anywhere, and must never be presented as pass lines.
// - Stage 1 remains the only focus stage. A later stage may become the
//   focus only after the previous stage cleared AND its calibration status
//   is 'calibrated' (see currentFocusStageId) — with provisional
//   calibration everywhere, Stage 2-4 can only collect observations.
// - Preconditions mirror Stage 1: no analysis, unconfirmed markers or an
//   unusable camera angle means 'unmeasurable' with a reason code, never a
//   guessed number.
import { STAGE1_ID } from './focus-stage.mjs';

export const OBSERVATION_VERSION = 'stage-observations-1';
// Swings of confirmed analyses that must be hand-checked against real
// videos before any of these stages may switch from observing to judging.
export const MIN_CALIBRATION_SAMPLES = 20;

export const STAGE2_ID = 'stage2-top-position';
export const STAGE3_ID = 'stage3-downswing-path';
export const STAGE4_ID = 'stage4-finish-stability';
export const OBSERVATION_STAGE_IDS = [STAGE2_ID, STAGE3_ID, STAGE4_ID];

const calibration = Object.freeze({ status: 'provisional', minSamples: MIN_CALIBRATION_SAMPLES });

export const STAGE2_CONFIG = Object.freeze({
  id: STAGE2_ID,
  name: '顶点位置',
  mode: 'observation',
  calibration,
  method: 'top-hands-head-knee-1',
  ruleVersion: OBSERVATION_VERSION,
  acceptedAngles: ['face', 'side', 'dtl'],
  // The trail-knee projection is only meaningful from a profile view; from
  // the front, leg rotation dominates the projected angle.
  kneeAngles: ['side', 'dtl'],
  topWindowSeconds: 0.1,
  minSamples: 3,
  // Candidate lines for the future calibration pass ONLY. Status is pinned
  // to 'provisional'; nothing in this codebase compares a value to them.
  candidateThresholds: Object.freeze({
    status: 'provisional',
    handsToHeadDistanceMin: 0.30, // x torso length
    trailKneeAngleMax: 168, // degrees; above this the knee reads as locked
  }),
});
export const STAGE3_CONFIG = Object.freeze({
  id: STAGE3_ID,
  name: '下杆手部轨迹（代理指标）',
  mode: 'observation',
  calibration,
  method: 'downswing-handpath-proxy-1',
  ruleVersion: OBSERVATION_VERSION,
  // The hand-path-vs-body relationship is read from a profile view; a front
  // view mixes in across-body motion this proxy does not model.
  acceptedAngles: ['side', 'dtl'],
  candidateThresholds: Object.freeze({
    status: 'provisional',
    handPathDeltaMax: 0.10, // x torso length
  }),
});
export const STAGE4_CONFIG = Object.freeze({
  id: STAGE4_ID,
  name: '收杆稳定性',
  mode: 'observation',
  calibration,
  method: 'finish-centre-stability-1',
  ruleVersion: OBSERVATION_VERSION,
  acceptedAngles: ['face', 'side', 'dtl'],
  windowSeconds: 1.2,
  minWindowSeconds: 0.5,
  minSamples: 8,
  maxGap: 0.25,
  candidateThresholds: Object.freeze({
    status: 'provisional',
    centreDriftMax: 0.30, // x torso length
    centrePathMax: 1.20, // x torso length
  }),
});
export const OBSERVATION_STAGES = [STAGE2_CONFIG, STAGE3_CONFIG, STAGE4_CONFIG];
export const OBSERVATION_REASONS = ['OK', 'NO_MARKERS', 'MARKERS_UNCONFIRMED', 'WRONG_ANGLE', 'ANGLE_LIMITED', 'INSUFFICIENT_KEYPOINTS', 'INSUFFICIENT_FRAMES', 'POSE_GAP', 'CROSSING_NOT_FOUND'];

// Which stage holds the focus, given each stage's stored state. Stage 1
// keeps the focus until it clears; a later stage needs its predecessor
// cleared AND its own calibration finished. Today every later stage is
// provisional, so after Stage 1 clears there is deliberately NO new focus
// until calibration work promotes one — observation collection continues
// regardless.
export function currentFocusStageId(statesById = {}) {
  const first = statesById[STAGE1_ID];
  if (!first || first.status !== 'cleared') return STAGE1_ID;
  for (const config of OBSERVATION_STAGES) {
    if (config.calibration.status !== 'calibrated') continue;
    const state = statesById[config.id];
    if (!state || state.status !== 'cleared') return config.id;
  }
  return null;
}

// --- shared geometry helpers (mirroring analysis.mjs conventions) ---------
const good = p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.visibility ?? 0) >= .65;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b, aspect) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
export const median = xs => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const round = (v, d) => v == null ? null : Math.round(v * 10 ** d) / 10 ** d;
// Torso length of one frame (shoulder midpoint to hip midpoint), or null
// when the four torso points are not all usable or the figure is degenerate.
function torsoLength(p, aspect) {
  if (![11, 12, 23, 24].every(i => good(p?.[i]))) return null;
  const length = dist(mid(p[11], p[12]), mid(p[23], p[24]), aspect);
  return length >= .05 ? length : null;
}
// Projected joint angle at b for the chain a-b-c, in degrees. Null when any
// point is unusable or a segment is too short to carry an angle (the same
// guard hogan-rules.mjs uses).
function jointAngle(p, a, b, c, aspect) {
  if (![a, b, c].every(i => good(p?.[i]))) return null;
  const u = dist(p[a], p[b], aspect), v = dist(p[c], p[b], aspect);
  if (Math.min(u, v) < .04) return null;
  const dot = ((p[a].x - p[b].x) * (p[c].x - p[b].x) * aspect * aspect + (p[a].y - p[b].y) * (p[c].y - p[b].y)) / (u * v);
  return Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
}
// Precondition gate shared by all three stages, in Stage 1's order: markers
// exist and are ordered, then confirmed, then the camera angle is usable.
function preconditions(input, config) {
  const m = input?.markers;
  if (!m || ![m.address, m.top, m.impact].every(Number.isFinite) || !(m.address < m.top && m.top < m.impact)) return 'NO_MARKERS';
  if (!m.confirmed) return 'MARKERS_UNCONFIRMED';
  if (!config.acceptedAngles.includes(input?.angle)) return 'WRONG_ANGLE';
  return null;
}
function result(config, measures, details = {}) {
  const measured = Object.values(measures).some(m => m.value != null);
  const firstReason = Object.values(measures).find(m => m.value == null)?.reason ?? null;
  return {
    stageId: config.id, method: config.method, mode: 'observation', verdict: null,
    status: measured ? 'measured' : 'unmeasurable',
    reason: measured ? null : firstReason,
    measures, details,
  };
}
const blocked = (config, reason) => ({
  stageId: config.id, method: config.method, mode: 'observation', verdict: null,
  status: 'unmeasurable', reason, measures: {}, details: {},
});
// Frames usable for measurement around a moment: single-person frames only
// (a second person makes every body-relative number ambiguous).
const usableFrames = (frames, from, to) => (frames || []).filter(f => f.t >= from - 1e-9 && f.t <= to + 1e-9 && !(f.poseCount > 1));

// --- Stage 2: top position -------------------------------------------------
// (a) handsToHeadDistance: the closest either wrist comes to the head
// (nose / ears) around the top, normalized by torso length — the user's
// "hands up by the ear" fault, as a number. (b) trailKneeAngle: projected
// angle of the trail knee at the top; near 180 reads as locked straight.
// Each measure stands on its own samples; one can be measurable while the
// other is not (e.g. knee from a front view is ANGLE_LIMITED).
export function measureTopPosition(frames, markers, aspect = 16 / 9, input = {}) {
  const config = STAGE2_CONFIG;
  const blockedReason = preconditions({ markers, angle: input.angle }, config);
  if (blockedReason) return blocked(config, blockedReason);
  const trailSide = input.trailSide === 'left' ? 'left' : 'right';
  const window = usableFrames(frames, markers.top - config.topWindowSeconds, markers.top + config.topWindowSeconds);
  // (a) hands to head
  const handSamples = [];
  for (const f of window) {
    const scale = torsoLength(f.p, aspect);
    if (!scale) continue;
    const heads = [0, 7, 8].filter(i => good(f.p?.[i])).map(i => f.p[i]);
    const wrists = [15, 16].filter(i => good(f.p?.[i])).map(i => f.p[i]);
    if (!heads.length || !wrists.length) continue;
    handSamples.push(Math.min(...wrists.flatMap(w => heads.map(h => dist(w, h, aspect)))) / scale);
  }
  const handsToHeadDistance = handSamples.length >= config.minSamples
    ? { value: round(median(handSamples), 3), unit: 'torso', reason: null, samples: handSamples.length }
    : { value: null, unit: 'torso', reason: 'INSUFFICIENT_KEYPOINTS', samples: handSamples.length };
  // (b) trail knee at the top (profile views only)
  const leg = trailSide === 'left' ? [23, 25, 27] : [24, 26, 28];
  let trailKneeAngle;
  if (!config.kneeAngles.includes(input.angle)) {
    trailKneeAngle = { value: null, unit: 'deg', reason: 'ANGLE_LIMITED', samples: 0, side: trailSide };
  } else {
    const kneeSamples = window.map(f => jointAngle(f.p, leg[0], leg[1], leg[2], aspect)).filter(Number.isFinite);
    trailKneeAngle = kneeSamples.length >= config.minSamples
      ? { value: round(median(kneeSamples), 1), unit: 'deg', reason: null, samples: kneeSamples.length, side: trailSide }
      : { value: null, unit: 'deg', reason: 'INSUFFICIENT_KEYPOINTS', samples: kneeSamples.length, side: trailSide };
  }
  return result(config, { handsToHeadDistance, trailKneeAngle }, { trailSide, windowFrames: window.length });
}

// --- Stage 3: downswing hand-path PROXY ------------------------------------
// This is a proxy built from wrist keypoints only. It does NOT measure the
// club shaft plane, the clubhead path or anything else the pose model
// cannot see, and it is named a proxy everywhere it appears.
// Construction: find the moment the tracked wrist rises to waist height on
// the backswing and the moment it descends back to waist height on the
// downswing (same height band and travel guard as the Stage 1 keyframe
// locator). At each crossing, measure the wrist's horizontal distance from
// the hip centre, normalized by torso length. handPathDelta = down - up:
// positive means the hands pass farther from the body on the way down than
// on the way up (the hand-path shape associated with a steep, over-the-top
// move); negative means they pass closer (associated with shallowing).
export function measureDownswingProxy(frames, markers, aspect = 16 / 9, input = {}) {
  const config = STAGE3_CONFIG;
  const blockedReason = preconditions({ markers, angle: input.angle }, config);
  if (blockedReason) return blocked(config, blockedReason);
  const segment = usableFrames(frames, markers.address, markers.impact);
  const fails = reason => ({ ...blocked(config, reason), measures: { handPathDelta: { value: null, unit: 'torso', reason }, upCrossBodyDistance: { value: null, unit: 'torso', reason }, downCrossBodyDistance: { value: null, unit: 'torso', reason } } });
  if (segment.length < 5) return fails('INSUFFICIENT_FRAMES');
  const wrist = [15, 16].reduce((best, i) => segment.filter(f => good(f.p?.[i])).length > segment.filter(f => good(f.p?.[best])).length ? i : best, 15);
  const usable = segment.filter(f => good(f.p?.[wrist]) && good(f.p?.[23]) && good(f.p?.[24]) && torsoLength(f.p, aspect));
  if (usable.length < 5) return fails('INSUFFICIENT_KEYPOINTS');
  const scale = median(usable.map(f => torsoLength(f.p, aspect)));
  const hipY = median(usable.slice(0, 3).map(f => (f.p[23].y + f.p[24].y) / 2));
  const threshold = hipY + .12 * scale, travel = .35 * scale; // same band as findWaistKeyframe
  const smoothY = i => { const s = usable.slice(Math.max(0, i - 2), i + 3); return s.reduce((a, f) => a + f.p[wrist].y, 0) / s.length; };
  const bodyDistance = f => Math.abs(f.p[wrist].x - (f.p[23].x + f.p[24].x) / 2) * aspect / scale;
  const startX = usable[0].p[wrist].x;
  let upIndex = -1;
  for (let i = 1; i < usable.length && usable[i].t <= markers.top + 1e-9; i++) {
    if (smoothY(i) <= threshold && Math.abs(usable[i].p[wrist].x - startX) * aspect >= travel) { upIndex = i; break; }
  }
  let downIndex = -1;
  if (upIndex >= 0) {
    const topIndex = usable.reduce((best, f, i) => Math.abs(f.t - markers.top) < Math.abs(usable[best].t - markers.top) ? i : best, 0);
    for (let i = topIndex + 1; i < usable.length; i++) {
      if (smoothY(i) >= threshold) { downIndex = i; break; }
    }
  }
  if (upIndex < 0 || downIndex < 0) return fails('CROSSING_NOT_FOUND');
  const up = bodyDistance(usable[upIndex]), down = bodyDistance(usable[downIndex]);
  return result(config, {
    handPathDelta: { value: round(down - up, 3), unit: 'torso', reason: null },
    upCrossBodyDistance: { value: round(up, 3), unit: 'torso', reason: null },
    downCrossBodyDistance: { value: round(down, 3), unit: 'torso', reason: null },
  }, { wrist, upCrossTime: usable[upIndex].t, downCrossTime: usable[downIndex].t });
}

// --- Stage 4: finish stability ----------------------------------------------
// After impact, how much does the body centre (midpoint of the shoulder and
// hip centres) move? centreDrift is the largest displacement from the impact
// position over the window; centrePath is the total path travelled — a
// golfer who wobbles back and forth can have a small drift but a long path,
// so both are recorded. A clip that ends almost at impact cannot show a
// finish at all: that is INSUFFICIENT_FRAMES, not a stable finish.
export function measureFinishStability(frames, markers, aspect = 16 / 9, input = {}) {
  const config = STAGE4_CONFIG;
  const blockedReason = preconditions({ markers, angle: input.angle }, config);
  if (blockedReason) return blocked(config, blockedReason);
  const fails = reason => ({ ...blocked(config, reason), measures: { centreDrift: { value: null, unit: 'torso', reason }, centrePath: { value: null, unit: 'torso', reason } } });
  const all = frames || [];
  const lastT = all.length ? Math.max(...all.map(f => f.t)) : null;
  if (lastT == null || lastT < markers.impact + config.minWindowSeconds) return fails('INSUFFICIENT_FRAMES');
  const window = usableFrames(all, markers.impact, markers.impact + config.windowSeconds)
    .filter(f => torsoLength(f.p, aspect));
  if (window.length < config.minSamples) return fails('INSUFFICIENT_KEYPOINTS');
  if (window.some((f, i) => i && f.t - window[i - 1].t > config.maxGap)) return fails('POSE_GAP');
  const scale = median(window.map(f => torsoLength(f.p, aspect)));
  const centre = f => { const s = mid(f.p[11], f.p[12]), h = mid(f.p[23], f.p[24]); return { x: (s.x + h.x) / 2, y: (s.y + h.y) / 2 }; };
  const origin = centre(window[0]);
  let drift = 0, pathLength = 0;
  for (let i = 0; i < window.length; i++) {
    drift = Math.max(drift, dist(centre(window[i]), origin, aspect) / scale);
    if (i) pathLength += dist(centre(window[i]), centre(window[i - 1]), aspect) / scale;
  }
  return result(config, {
    centreDrift: { value: round(drift, 3), unit: 'torso', reason: null, samples: window.length },
    centrePath: { value: round(pathLength, 3), unit: 'torso', reason: null, samples: window.length },
  }, { windowSeconds: round(window.at(-1).t - markers.impact, 3) });
}

export const STAGE_MEASURERS = Object.freeze({
  [STAGE2_ID]: measureTopPosition,
  [STAGE3_ID]: measureDownswingProxy,
  [STAGE4_ID]: measureFinishStability,
});

// Distribution of the stored observations for one stage: the latest record
// per video counts once (re-measuring a swing appends a new record; the
// calibration sample is swings, not computations). Only finite measured
// values enter the distribution; unmeasurable records count as attempts.
export function summarizeObservations(records = [], stageId) {
  const mine = (records || []).filter(r => r && r.stage_id === stageId);
  const byVideo = new Map();
  for (const record of mine) {
    const key = record.video_id ?? record.id;
    const prev = byVideo.get(key);
    if (!prev || String(record.created_at ?? '') >= String(prev.created_at ?? '')) byVideo.set(key, record);
  }
  const latest = [...byVideo.values()];
  const summary = { stageId, swings: latest.length, measured: 0, measures: {} };
  const keys = new Set();
  for (const record of latest) for (const key of Object.keys(record.values || {})) keys.add(key);
  for (const key of keys) {
    const values = latest.map(r => r.values?.[key]?.value).filter(Number.isFinite);
    if (values.length) summary.measures[key] = { count: values.length, median: round(median(values), 3), min: round(Math.min(...values), 3), max: round(Math.max(...values), 3) };
  }
  summary.measured = latest.filter(r => r.status === 'measured').length;
  return summary;
}
