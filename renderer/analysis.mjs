import { knownView } from './view-detection.mjs';
export const ANALYSIS_VERSION = '0.1.0';
export const MODEL = 'MediaPipe Pose Full v1 / tasks-vision 0.10.32';
const good = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.visibility ?? 0) >= .65;
const mid = (a,b) => ({ x: (a.x+b.x)/2, y: (a.y+b.y)/2 });
const dist = (a,b,aspect) => Math.hypot((a.x-b.x)*aspect, a.y-b.y);
export const mean = xs => xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : null;
export const sd = xs => xs.length > 1 ? Math.sqrt(mean(xs.map(x=>(x-mean(xs))**2))) : null;
export const median = xs => { if(!xs.length) return null; const s=[...xs].sort((a,b)=>a-b); return s.length%2 ? s[s.length>>1] : (s[s.length/2-1]+s[s.length/2])/2; };
export const nearest = (frames,t) => frames.reduce((a,b)=>!a || Math.abs(b.t-t)<Math.abs(a.t-t)?b:a, null);

// --- Freeze duration & time baseline (Task 2) ------------------------------
// Thresholds for settled-stance detection. Versioned and snapshotted into
// each saved analysis (analysis.freezeConfig) so a stored freezeDuration can
// always be reproduced against the exact values that produced it.
export const SETTLED_CONFIG = Object.freeze({
  version: 'settled-detection-1',
  // A still window must last at least this long (media seconds) to count.
  minStillDuration: .5,
  // Max displacement of the shoulder/hip centre (and of the tracked wrist)
  // inside the window, normalized by torso length.
  maxWindowDisplacement: .06,
  // Largest tolerated gap between consecutive usable samples in the window.
  maxGap: .2,
  minVisibility: .65,
});
export const FREEZE_REASONS = ['NO_SETTLED_WINDOW','CLIP_STARTS_DURING_SETTLE','INSUFFICIENT_PREROLL','POSE_GAP','TIMEBASE_UNKNOWN','MARKERS_UNCONFIRMED','ORDER_INVALID'];
const freezeGood = (p,i) => p?.[i] && Number.isFinite(p[i].x) && Number.isFinite(p[i].y) && (p[i].visibility ?? 0) >= SETTLED_CONFIG.minVisibility;
// Find the start of the last still window ending at the takeaway point.
// settledAt is that window's first sample time. The window is the longest
// suffix of pre-address samples whose body centre (and wrist, when tracked)
// stays within maxWindowDisplacement of its end position. Returns
// { settledAt, reason } with exactly one of the two set.
export function detectSettled(frames, address, aspect = 16/9, config = SETTLED_CONFIG) {
  if (!Number.isFinite(address)) return { settledAt: null, reason: 'NO_SETTLED_WINDOW' };
  const usable = frames.filter(f => f.t <= address + 1e-9 && [11,12,23,24].every(i => freezeGood(f.p, i)));
  if (usable.length < 2) return { settledAt: null, reason: 'NO_SETTLED_WINDOW' };
  // Pick the wrist that is visible more often before address, like suggestMarkers.
  const wrist = usable.filter(f=>freezeGood(f.p,15)).length >= usable.filter(f=>freezeGood(f.p,16)).length ? 15 : 16;
  const scale = median(usable.map(f => dist(mid(f.p[11],f.p[12]), mid(f.p[23],f.p[24]), aspect)).filter(Number.isFinite));
  if (!scale || scale < .05) return { settledAt: null, reason: 'NO_SETTLED_WINDOW' };
  const centre = f => { const s = mid(f.p[11],f.p[12]), h = mid(f.p[23],f.p[24]); return { x: (s.x+h.x)/2, y: (s.y+h.y)/2 }; };
  const end = usable.at(-1);
  // Stillness near address must actually reach address; a long pose gap right
  // before takeaway means the end of the still window is unobserved.
  if (address - end.t > config.maxGap) return { settledAt: null, reason: 'POSE_GAP' };
  // Reference position is the median of the last few samples, not the single
  // address sample: the wrist/club often starts moving on that exact frame,
  // and one jittered frame must not poison the whole window.
  const tail = usable.slice(-3);
  const med = xs => { const s = [...xs].sort((a,b)=>a-b); return s[s.length>>1]; };
  const endC = { x: med(tail.map(f=>centre(f).x)), y: med(tail.map(f=>centre(f).y)) };
  const tailW = tail.filter(f=>freezeGood(f.p, wrist));
  const endW = tailW.length ? { x: med(tailW.map(f=>f.p[wrist].x)), y: med(tailW.map(f=>f.p[wrist].y)) } : null;
  let startIdx = usable.length - 1;
  for (let i = usable.length - 2; i >= 0; i--) {
    const f = usable[i];
    if (dist(centre(f), endC, aspect) / scale > config.maxWindowDisplacement) break;
    if (endW && freezeGood(f.p, wrist) && dist(f.p[wrist], endW, aspect) / scale > config.maxWindowDisplacement) break;
    startIdx = i;
  }
  const windowSamples = usable.slice(startIdx);
  // A pose gap inside the candidate window invalidates it: stillness was not
  // continuously observed.
  if (windowSamples.some((f,i) => i && f.t - windowSamples[i-1].t > config.maxGap)) return { settledAt: null, reason: 'POSE_GAP' };
  const settledAt = windowSamples[0].t, duration = address - settledAt;
  // A window of one or two samples is not a still window at all (continuous
  // motion right up to takeaway); a real but short stillness is reported as
  // insufficient pre-roll instead.
  if (windowSamples.length < 3 || duration * 5 < config.minStillDuration) return { settledAt: null, reason: 'NO_SETTLED_WINDOW' };
  // The window reaching the very first sample means the golfer was already
  // settled when the clip began: the true start is truncated, not observed.
  if (startIdx === 0) return { settledAt: null, reason: 'CLIP_STARTS_DURING_SETTLE' };
  if (duration < config.minStillDuration) return { settledAt: null, reason: 'INSUFFICIENT_PREROLL' };
  return { settledAt, reason: null };
}
// --- Waist-height keyframe (Task 4, Stage 1) -------------------------------
// Locate the frame the user should LOOK AT for the waist-height takeaway
// check: between address and top, the first moment the (better-observed)
// wrist rises to hip height after the takeaway is actually underway. This
// only positions a frame for human confirmation — it never judges the
// clubhead or the clubface, which pose keypoints cannot see.
export const KEYFRAME_METHOD = 'lead-wrist-hip-height-1';
export function findWaistKeyframe(frames, markers, aspect = 16/9) {
  const fail = reason => ({ keyframeTime: null, method: KEYFRAME_METHOD, wrist: null, confidence: 0, reason });
  if (!markers || !Number.isFinite(markers.address) || !Number.isFinite(markers.top) || !(markers.address < markers.top)) return fail('NO_MARKERS');
  const segment = (frames || []).filter(f => f.t >= markers.address - 1e-9 && f.t <= markers.top + 1e-9);
  if (segment.length < 3) return fail('INSUFFICIENT_FRAMES');
  const wrist = [15, 16].reduce((best, i) => segment.filter(f => good(f.p?.[i])).length > segment.filter(f => good(f.p?.[best])).length ? i : best, 15);
  const usable = segment.filter(f => good(f.p?.[wrist]) && good(f.p?.[23]) && good(f.p?.[24]));
  if (usable.length < 3) return fail('KEYFRAME_UNCLEAR');
  const scales = usable.filter(f => good(f.p?.[11]) && good(f.p?.[12])).map(f => dist(mid(f.p[11], f.p[12]), mid(f.p[23], f.p[24]), aspect)).filter(v => Number.isFinite(v) && v >= .05);
  if (!scales.length) return fail('KEYFRAME_UNCLEAR');
  const scale = median(scales);
  const hipY = median(usable.slice(0, 3).map(f => (f.p[23].y + f.p[24].y) / 2));
  const startX = usable[0].p[wrist].x;
  const smoothY = i => mean(usable.slice(Math.max(0, i - 2), i + 3).map(f => f.p[wrist].y));
  // The wrist starts below hip height (hands hang to about mid-thigh with an
  // iron). It counts as "at waist height" once it rises to just below the
  // hip line AND has travelled sideways — without the travel guard, a wrist
  // that already sits near hip height at address would match frame zero.
  const threshold = hipY + .12 * scale, travel = .35 * scale;
  for (let i = 1; i < usable.length; i++) {
    if (smoothY(i) <= threshold && Math.abs(usable[i].p[wrist].x - startX) * aspect >= travel) {
      return { keyframeTime: usable[i].t, method: KEYFRAME_METHOD, wrist, confidence: Math.round(usable.length / segment.length * 100) / 100, reason: null };
    }
  }
  return fail('KEYFRAME_UNCLEAR');
}
// captureTiming: { sourceFps, slowMotionFactor, basis, timingQuality, choice }
// basis ∈ embedded_metadata / user_confirmed / unknown;
// timingQuality ∈ real_time / slow_motion_corrected / media_time_only / insufficient.
export function normalizeCaptureTiming(ct) {
  if (!ct || typeof ct !== 'object') return null;
  const basis = ['embedded_metadata','user_confirmed','unknown'].includes(ct.basis) ? ct.basis : 'unknown';
  const timingQuality = ['real_time','slow_motion_corrected','media_time_only','insufficient'].includes(ct.timingQuality) ? ct.timingQuality : 'insufficient';
  const slowMotionFactor = Number.isFinite(+ct.slowMotionFactor) && +ct.slowMotionFactor > 0 ? +ct.slowMotionFactor : null;
  const sourceFps = Number.isFinite(+ct.sourceFps) && +ct.sourceFps > 0 ? +ct.sourceFps : null;
  return { sourceFps, slowMotionFactor, basis, timingQuality, choice: typeof ct.choice === 'string' ? ct.choice : undefined };
}
// UI choice -> captureTiming. Slow motion is only "corrected" when the user
// explicitly confirms the factor; nothing is guessed from fps or filenames.
export function captureTimingFromChoice(choice, sourceFps = null) {
  const base = { sourceFps: Number.isFinite(+sourceFps) && +sourceFps > 0 ? +sourceFps : null, choice };
  if (choice === 'real') return { ...base, slowMotionFactor: 1, basis: 'user_confirmed', timingQuality: 'real_time' };
  const slow = /^slow([248])$/.exec(choice || '');
  if (slow) return { ...base, slowMotionFactor: +slow[1], basis: 'user_confirmed', timingQuality: 'slow_motion_corrected' };
  return { ...base, slowMotionFactor: null, basis: 'unknown', timingQuality: 'media_time_only' };
}
// Convert a media-time span to real seconds under a captureTiming, or null
// when the time baseline does not support a real-time claim.
export function realSeconds(mediaSeconds, captureTiming) {
  const ct = normalizeCaptureTiming(captureTiming);
  if (!ct || !Number.isFinite(mediaSeconds)) return null;
  if (ct.timingQuality === 'real_time') return mediaSeconds;
  if (ct.timingQuality === 'slow_motion_corrected' && ct.slowMotionFactor) return mediaSeconds / ct.slowMotionFactor;
  return null;
}
export function suggestMarkers(frames, aspect = 16/9) {
  // In a down-the-line view one wrist is frequently hidden behind the other.
  // Use one consistent, better-observed wrist instead of switching sides per frame.
  const wrist = frames.filter(f=>good(f.p?.[15])).length >= frames.filter(f=>good(f.p?.[16])).length ? 15 : 16;
  const visible = frames.filter(f=>good(f.p?.[wrist]));
  if (visible.length < 15) return null;
  const wristY = i => mean(visible.slice(Math.max(0,i-2),i+3).map(f=>f.p[wrist].y));
  const ys = visible.map((_,i)=>wristY(i));
  const base = mean(ys.slice(0,5));
  // First raised local apex that returns near address height, not the highest
  // wrist in the entire clip (which is often the follow-through).
  for(let top=3;top<visible.length-4;top++) {
    if(base-ys[top]<.08 || ys[top]>Math.min(...ys.slice(top-3,top+4))) continue;
    const returned=ys.findIndex((y,i)=>i>top+2 && visible[i].t-visible[top].t>=.1 && visible[i].t-visible[top].t<=3 && y>=base-.04);
    if(returned<0) continue;
    let address=0;
    for(let i=0;i<top;i++) if(ys[i]>=base-.025) address=i;
    if(visible[top].t-visible[address].t<.2) continue;
    const span=frames.filter(f=>f.t>=visible[address].t&&f.t<=visible[returned].t);
    const observed=visible.slice(address,returned+1);
    if(observed.length<span.length*.75||observed.some((f,i)=>i&&f.t-observed[i-1].t>.2)) continue;
    const settled = detectSettled(frames, visible[address].t, aspect);
    return {address:visible[address].t,top:visible[top].t,impact:visible[returned].t,confirmed:false,settledAt:settled.settledAt,settledSource:'auto'};
  }
  return null;
}
// Compute freezeDuration into `result`; returns the failure reason or null.
// A manually corrected settledAt (markers.settledAt) wins; otherwise the
// settled window is re-detected so the reason always matches current frames.
function freezeMetric(frames, markers, aspect, captureTiming, result) {
  const ct = normalizeCaptureTiming(captureTiming);
  if (!ct || !['real_time','slow_motion_corrected'].includes(ct.timingQuality)) return 'TIMEBASE_UNKNOWN';
  if (ct.timingQuality === 'slow_motion_corrected' && !ct.slowMotionFactor) return 'TIMEBASE_UNKNOWN';
  let settledAt = Number.isFinite(markers.settledAt) ? markers.settledAt : null;
  if (settledAt == null) {
    const detected = detectSettled(frames, markers.address, aspect);
    if (detected.settledAt == null) return detected.reason;
    settledAt = detected.settledAt;
  }
  if (!(settledAt < markers.address)) return 'ORDER_INVALID';
  const real = realSeconds(markers.address - settledAt, ct);
  if (real == null) return 'TIMEBASE_UNKNOWN';
  result.freezeDuration = real;
  return null;
}
// --- Vertical movement ------------------------------------------------------
// headTravel mixes up/down with sideways movement. This keeps only the
// vertical part, for the body centre (shoulder and hip midpoints) and the
// nose, at the top and near impact, as % of the torso length at address.
// Positive = higher on screen than at address. It is a 2D screen measure: a
// moving camera changes it, so it describes and never judges.
export const RISE_WINDOW = .1;
export function verticalRise(frames, markers, aspect = 16/9) {
  const none = { bodyRiseTop: null, headRiseTop: null, bodyRiseImpact: null, headRiseImpact: null };
  if (![markers?.address, markers?.top, markers?.impact].every(Number.isFinite) || !(markers.address < markers.top && markers.top < markers.impact)) return none;
  const usable = frames.filter(f => !(f.poseCount > 1) && [11,12,23,24].every(i => good(f.p?.[i])));
  // The median of nearby frames keeps one jittered keypoint from deciding it.
  const around = t => {
    const near = usable.filter(f => Math.abs(f.t - t) <= RISE_WINDOW + 1e-9);
    if (near.length < 3) return null;
    const heads = near.filter(f => good(f.p[0]));
    return {
      body: median(near.map(f => (f.p[11].y + f.p[12].y + f.p[23].y + f.p[24].y) / 4)),
      head: heads.length >= 3 ? median(heads.map(f => f.p[0].y)) : null,
      scale: median(near.map(f => dist(mid(f.p[11],f.p[12]), mid(f.p[23],f.p[24]), aspect))),
    };
  };
  const start = around(markers.address); if (!start || start.scale < .05) return none;
  const rise = (key, at) => start[key] == null || at?.[key] == null ? null : (start[key] - at[key]) / start.scale * 100;
  const top = around(markers.top), impact = around(markers.impact);
  return { bodyRiseTop: rise('body', top), headRiseTop: rise('head', top), bodyRiseImpact: rise('body', impact), headRiseImpact: rise('head', impact) };
}
export function metrics(frames, markers, aspect = 16/9, captureTiming = null) {
  const result = { coverage: 0, headTravel: null, torsoChange: null, backswing: null, downswing: null, tempo: null, bodyRiseTop: null, headRiseTop: null, bodyRiseImpact: null, headRiseImpact: null, freezeDuration: null, freezeReason: null, timingQuality: normalizeCaptureTiming(captureTiming)?.timingQuality ?? null };
  if (!frames.length) { result.freezeReason = markers?.confirmed ? 'NO_SETTLED_WINDOW' : 'MARKERS_UNCONFIRMED'; return result; }
  const full = frames.filter(f=>f.poseCount!==2&&[0,11,12,23,24].every(i=>good(f.p?.[i])));
  result.coverage = full.length / frames.length;
  if (!markers?.confirmed) { result.freezeReason = 'MARKERS_UNCONFIRMED'; return result; }
  if (!(markers.address < markers.top && markers.top < markers.impact)) { result.freezeReason = 'ORDER_INVALID'; return result; }
  // Freeze is measured on the pre-address segment only; it is computed before
  // the address->impact quality gates so a freeze result (or its failure
  // reason) never depends on, or erases, the other metrics.
  result.freezeReason = freezeMetric(frames, markers, aspect, captureTiming, result);
  const segment = frames.filter(f=>f.t>=markers.address && f.t<=markers.impact);
  if (segment.length < 5) return result;
  const visible = segment.filter(f=>!(f.poseCount>1)&&[0,11,12,23,24].every(i=>good(f.p?.[i])));
  if (visible.length / segment.length < .75) return result;
  // Never bridge a large occlusion or an incorrectly marked timestamp.
  if (visible[0].t-markers.address>.2 || markers.impact-visible.at(-1).t>.2 || visible.some((f,i)=>i && f.t-visible[i-1].t>.2)) return result;
  const first = visible[0].p, shoulder = mid(first[11],first[12]), hip = mid(first[23],first[24]);
  const scale = dist(shoulder,hip,aspect);
  if (scale < .05) return result;
  const head = visible.map(f=>dist(f.p[0],first[0],aspect)/scale * 100);
  const tilt = p => Math.atan2((mid(p[11],p[12]).x-mid(p[23],p[24]).x)*aspect, mid(p[23],p[24]).y-mid(p[11],p[12]).y)*180/Math.PI;
  result.headTravel = Math.max(...head);
  result.torsoChange = Math.max(...visible.map(f=>Math.abs(tilt(f.p)-tilt(first))));
  Object.assign(result, verticalRise(frames, markers, aspect));
  result.backswing = markers.top-markers.address;
  result.downswing = markers.impact-markers.top;
  if (result.downswing >= .1 && result.downswing <= 2 && result.backswing >= .2) result.tempo=result.backswing/result.downswing;
  return result;
}
export function comparable(a,b) {
  return knownView(a.angle) && knownView(b.angle) && a.user_id===b.user_id && a.angle===b.angle && a.club===b.club && a.setup===b.setup && a.analysis?.version===b.analysis?.version;
}
export function progressSummary(videos, reference) {
  const baseline = { ...reference, analysis: { version: reference.analysis?.version || ANALYSIS_VERSION } };
  const usable=videos.filter(v=>!v.is_reference && v.captured_at && v.analysis?.markers?.confirmed && v.analysis?.metrics?.tempo!=null && comparable(v,baseline)).sort((a,b)=>a.captured_at.localeCompare(b.captured_at)||(a.source_start||0)-(b.source_start||0));
  if(usable.length<6) return { count:usable.length, enough:false };
  const early=usable.slice(0,3).map(v=>v.analysis.metrics.tempo), recent=usable.slice(-3).map(v=>v.analysis.metrics.tempo);
  return { count:usable.length,enough:true,early:mean(early),recent:mean(recent),earlySD:sd(early),recentSD:sd(recent) };
}
// Freeze-only comparability gate (Task 2): on top of the usual same-condition
// rules, both sides need confirmed markers, a measured freezeDuration and a
// real-time (or slow-motion-corrected) time baseline. A media_time_only side
// can never enter a freeze baseline.
export function freezeComparable(a,b) {
  if (!comparable(a,b)) return false;
  return [a,b].every(v => v.analysis?.markers?.confirmed && Number.isFinite(v.analysis?.metrics?.freezeDuration)
    && ['real_time','slow_motion_corrected'].includes(normalizeCaptureTiming(v.analysis?.captureTiming)?.timingQuality));
}
export function freezeBaseline(videos, reference) {
  if (!reference?.captured_at || !Number.isFinite(reference?.analysis?.metrics?.freezeDuration)) return null;
  const earlier = videos.filter(v => v.id !== reference.id && !v.is_reference && v.captured_at
    && (v.captured_at < reference.captured_at || (v.captured_at === reference.captured_at && (v.source_start ?? 0) < (reference.source_start ?? 0)))
    && freezeComparable(v, reference))
    .sort((a,b) => b.captured_at.localeCompare(a.captured_at) || (b.source_start || 0) - (a.source_start || 0)).slice(0,5);
  if (earlier.length < 3) return null;
  return { count: earlier.length, median: median(earlier.map(v => v.analysis.metrics.freezeDuration)) };
}
