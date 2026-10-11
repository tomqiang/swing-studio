// A clipping policy, separate from the immutable swing detector/config.
// Import has no confirmed slow-motion timebase: seconds here are MEDIA seconds.
export const PREROLL_POLICY = Object.freeze({version:'clip-preroll-media-1',mediaSeconds:1.5});
export function withPreroll(range){
  const candidate={...range,enabled:true,detected:{start:range.start,end:range.end,endReason:range.endReason},corrections:[]};
  if(range.startReason==='clipped'||!Number.isFinite(range.before)||range.before<range.start||range.before>range.end)return candidate;
  const start=Math.min(range.start,Math.max(0,range.before-PREROLL_POLICY.mediaSeconds));
  if(start<range.start){candidate.start=start;candidate.corrections.push({field:'start',from:range.start,to:start,reason:PREROLL_POLICY.version,policy:{...PREROLL_POLICY}});}
  return candidate;
}
export function comparePreroll(reports){
  const rows=reports.filter(r=>r.source==='auto'&&[r.detected_start,r.detected_end,r.before_at].every(Number.isFinite)&&r.before_at>=r.detected_start&&r.before_at<=r.detected_end).map(r=>{
    const proposal=withPreroll({start:r.detected_start,end:r.detected_end,before:r.before_at,startReason:r.start_reason});
    return {videoId:r.video_id,beforeMediaSeconds:r.before_at-r.detected_start,proposedMediaSeconds:r.before_at-proposal.start,clipped:r.start_reason==='clipped',exceedsClipLimit:proposal.end-proposal.start>20};
  });
  const short=key=>rows.filter(r=>r[key]<PREROLL_POLICY.mediaSeconds-1e-6).length;
  return {policy:PREROLL_POLICY,samples:rows.length,missing:reports.length-rows.length,beforeShortCount:short('beforeMediaSeconds'),proposedShortCount:short('proposedMediaSeconds'),freezeUnmeasurableRateBefore:null,freezeUnmeasurableRateAfter:null,note:'Boundary-only replay, not a freeze measurement. Full source frames and confirmed real-time basis are required for before/after freeze rates.',rows};
}
