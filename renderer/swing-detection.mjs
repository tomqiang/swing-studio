// Experimental 2D candidate detection. This is not a trained golf classifier.
//
// DETECTION_VERSION / DETECTION_CONFIG collect the exact thresholds the
// detector already used, so a detection report can snapshot them verbatim.
// Task 1 only gathers and exports the existing constants: no value and no
// detection behaviour changes here.
export const DETECTION_VERSION = 'swing-detection-1';
export const DETECTION_CONFIG = Object.freeze({
  pose: { minVisibility: .55, minScale: .05 },
  track: { minVisibleSamples: 10, smoothingWindow: .3 },
  stability: { minSamples: 4, minSpan: .35, maxGap: .26 },
  apex: {
    maxY: -.18, neighborWindow: .25, neighborDrop: .015,
    plateauMaxGap: .26, plateauMaxDeltaY: .03, plateauMaxDuration: .35,
    movementWindow: 2, movementMinDrop: .12,
  },
  lowPoint: { searchBack: 8, beforeTopOffset: .12, minDropFromTop: .55, minY: -.4 },
  impact: { searchForward: 4, afterTopOffset: .12, minDropFromTop: .55, minY: -.4 },
  clipped: { maxFirstSampleTime: .25, maxTopTime: 2, minDropFromTop: .25 },
  quality: { minCoverage: .75, maxGap: .4 },
  finish: {
    searchForward: 4, smoothingWindow: .2, impactAlignTolerance: .15,
    settled: { earliestAfterImpact: .55, minRise: .5, window: .45, maxSpread: .20, maxTravel: .23, endOffset: .25 },
    lowering: {
      earliestAfterImpact: .7, minRise: .65, higherCheckWindow: .2, higherCheckDelta: .06,
      window: .75, maxRiseBack: .12, minLoweredDrop: .4, minLoweredSamples: 3,
      minLoweredSpan: .2, maxLateral: .35, endOffset: .25,
    },
    fallbackOffset: 4.6, nextSearchLowY: -.3,
  },
  leadIn: { min: .75, backswingFactor: .8 },
  range: { minLength: .8, maxLength: 20 },
  dedupe: { topWindow: .75 },
});
const C = DETECTION_CONFIG;
const good = p => p && p.visibility >= C.pose.minVisibility && Number.isFinite(p.x) && Number.isFinite(p.y);
function poseSample(f, wrist, aspect) {
  const p = f.p; if (f.poseCount > 1 || ![11, 12, 23, 24, wrist].every(i => good(p?.[i]))) return null;
  const sx = (p[11].x + p[12].x) / 2, sy = (p[11].y + p[12].y) / 2, hx = (p[23].x + p[24].x) / 2, hy = (p[23].y + p[24].y) / 2;
  const scale = Math.hypot((sx - hx) * aspect, sy - hy); if (scale < C.pose.minScale) return null;
  return { t: f.t, x: (p[wrist].x - hx) * aspect / scale, y: (p[wrist].y - hy) / scale };
}
const continuous = window => window.length >= C.stability.minSamples && window.at(-1).t - window[0].t >= C.stability.minSpan && window.every((v, i) => !i || v.t - window[i - 1].t <= C.stability.maxGap);
function finishBoundary(frames, impact, duration, aspect) {
  const F = C.finish;
  const relevant = frames.filter(f => f.t >= impact.t && f.t <= impact.t + F.searchForward);
  // The wrist visible during the backswing may become occluded at the finish.
  // Select a consistent wrist for this phase, never switch sides per frame.
  const wrist = relevant.filter(f => good(f.p?.[15])).length >= relevant.filter(f => good(f.p?.[16])).length ? 15 : 16;
  const raw = relevant.map(f => poseSample(f, wrist, aspect)).filter(Boolean);
  const after = raw.map((s, i) => { const ns = raw.slice(Math.max(0, i - 1), i + 2).filter(v => Math.abs(v.t - s.t) < F.smoothingWindow); return { ...s, x: ns.reduce((a, v) => a + v.x, 0) / ns.length, y: ns.reduce((a, v) => a + v.y, 0) / ns.length }; });
  const impactY = raw[0]?.t - impact.t <= F.impactAlignTolerance ? raw[0].y : impact.y;
  for (const s of after) {
    if (s.t < impact.t + F.settled.earliestAfterImpact || s.y > impactY - F.settled.minRise) continue;
    // Include enough elapsed time at both 8 fps and 12 fps; a .4 s window at
    // 12 fps contains only .333 s of samples and cannot meet continuous().
    const window = after.filter(v => v.t >= s.t && v.t <= s.t + F.settled.window);
    if (!continuous(window)) continue;
    const spread = Math.max(...window.flatMap(a => window.map(b => Math.hypot(a.x - b.x, a.y - b.y))));
    const travel = window.reduce((sum, v, i) => sum + (i ? Math.hypot(v.x - window[i - 1].x, v.y - window[i - 1].y) : 0), 0);
    // Stability is relative to the torso. Walking after finishing should not
    // extend the clip just because the whole body is translating on screen.
    if (spread < F.settled.maxSpread && travel < F.settled.maxTravel) return { end: Math.min(duration, s.t + F.settled.endOffset), endReason: 'settled' };
  }
  // No held pose: look for a clear raised finish followed by lowering the arms.
  // This is an estimate, exposed as needing review instead of silently padding
  // until the golfer stops walking. Require sustained lowering and no gaps.
  for (const s of after) {
    if (s.t < impact.t + F.lowering.earliestAfterImpact || s.y > impactY - F.lowering.minRise) continue;
    if (after.some(v => Math.abs(v.t - s.t) < F.lowering.higherCheckWindow && v.y < s.y - F.lowering.higherCheckDelta)) continue;
    const window = after.filter(v => v.t >= s.t && v.t <= s.t + F.lowering.window);
    if (!continuous(window) || window.some((v, i) => i && v.y < window[i - 1].y - F.lowering.maxRiseBack)) continue;
    const lowered = window.filter(v => v.y > s.y + F.lowering.minLoweredDrop);
    if (lowered.length < F.lowering.minLoweredSamples || lowered.at(-1).t - lowered[0].t < F.lowering.minLoweredSpan) continue;
    if (Math.max(...window.map(v => Math.abs(v.x - s.x))) > F.lowering.maxLateral) continue;
    return { end: Math.min(duration, s.t + F.lowering.endOffset), endReason: 'lowering' };
  }
  return { end: Math.min(duration, impact.t + F.fallbackOffset), endReason: 'review' };
}
export function detectSwingRanges(frames, duration, aspect = 16 / 9) {
  if (!frames.length || !Number.isFinite(duration) || duration <= 0 || !Number.isFinite(aspect) || aspect <= 0) return [];
  // Track each wrist independently. Visibility across a long recording must
  // not decide which wrist is usable in a particular swing. Never splice two
  // anatomical tracks together to bridge occlusion.
  const found = [15, 16].flatMap(wrist => detectTrack(frames, duration, aspect, wrist));
  const ranked = found.sort((a, b) => (a.startReason === 'clipped') - (b.startReason === 'clipped') || b.quality - a.quality);
  const unique = [];
  for (const candidate of ranked) {
    if (unique.some(r => Math.abs(r.top - candidate.top) < C.dedupe.topWindow || Math.min(r.impact, candidate.impact) - Math.max(r.top, candidate.top) > 0)) continue;
    unique.push(candidate);
  }
  // Keep the full candidate (quality, wrist, stage times and reasons): the
  // detection report persisted by the import pipeline is built from these.
  return unique.sort((a, b) => a.start - b.start);
}
function detectTrack(frames, duration, aspect, wrist) {
  const samples = frames.map(f => poseSample(f, wrist, aspect));
  const visible = samples.filter(Boolean); if (visible.length < C.track.minVisibleSamples) return [];
  const smooth = visible.map((s, i) => { const ns = visible.slice(Math.max(0, i - 1), i + 2).filter(v => Math.abs(v.t - s.t) < C.track.smoothingWindow); return { ...s, y: ns.reduce((a, v) => a + v.y, 0) / ns.length }; });
  const candidates = []; let skipUntil = -1;
  for (let i = 2; i < smooth.length - 2; i++) {
    const top = smooth[i]; if (top.t < skipUntil || top.y > C.apex.maxY) continue;
    if (smooth.some(s => Math.abs(s.t - top.t) <= C.apex.neighborWindow && s.y < top.y - C.apex.neighborDrop)) continue;
    let plateau = i; while (plateau > 0 && smooth[plateau].t - smooth[plateau - 1].t <= C.apex.plateauMaxGap && Math.abs(smooth[plateau - 1].y - top.y) < C.apex.plateauMaxDeltaY) plateau--;
    if (top.t - smooth[plateau].t > C.apex.plateauMaxDuration) continue;
    // A held finish is not a new backswing apex: require movement on both sides.
    if (!smooth.some(s => s.t < top.t && s.t >= top.t - C.apex.movementWindow && s.y > top.y + C.apex.movementMinDrop) || !smooth.some(s => s.t > top.t && s.t <= top.t + C.apex.movementWindow && s.y > top.y + C.apex.movementMinDrop)) continue;
    let before = smooth.filter(s => s.t >= top.t - C.lowPoint.searchBack && s.t <= top.t - C.lowPoint.beforeTopOffset && s.y > top.y + C.lowPoint.minDropFromTop && s.y > C.lowPoint.minY).at(-1);
    const impact = smooth.find(s => s.t >= top.t + C.impact.afterTopOffset && s.t <= top.t + C.impact.searchForward && s.y > top.y + C.impact.minDropFromTop && s.y > C.impact.minY);
    let startReason = 'detected';
    // A recording already in motion has no observable address. Keep it as a
    // review candidate starting at the file boundary, not an invented start.
    if (!before && smooth[0].t <= C.clipped.maxFirstSampleTime && top.t <= C.clipped.maxTopTime && smooth[0].y > top.y + C.clipped.minDropFromTop) { before = smooth[0]; startReason = 'clipped'; }
    if (!before || !impact) continue;
    const span = samples.filter((s, j) => frames[j].t >= before.t && frames[j].t <= impact.t);
    const observed = span.filter(Boolean);
    if (observed.length / span.length < C.quality.minCoverage || observed.some((s, j) => j && s.t - observed[j - 1].t > C.quality.maxGap)) continue;
    const { end, endReason } = finishBoundary(frames, impact, duration, aspect);
    // Slow motion needs more lead-in than a fixed .75 s, otherwise the low
    // wrist crossing can be well after takeaway. Preserve ordinary padding.
    const leadIn = Math.max(C.leadIn.min, (top.t - before.t) * C.leadIn.backswingFactor);
    const start = startReason === 'clipped' ? 0 : Math.max(0, before.t - leadIn);
    if (end - start < C.range.minLength || end - start > C.range.maxLength) continue;
    // `impact` is only a 2D proxy for the impact moment (first low wrist
    // sample after the top); the persisted report stores it as impactProxyAt.
    candidates.push({ start: +start.toFixed(2), end: +end.toFixed(2), before: +before.t.toFixed(2), top: +top.t.toFixed(2), impact: impact.t, startReason, endReason, quality: observed.length / span.length, wrist });
    // A long held finish followed by arm lowering is not another backswing.
    skipUntil = smooth.find(s => s.t >= end && s.y > C.finish.nextSearchLowY)?.t ?? duration;
  }
  return candidates;
}
