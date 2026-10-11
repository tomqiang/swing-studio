import { knownView } from './view-detection.mjs';
export const ANALYSIS_VERSION = '0.1.0';
export const MODEL = 'MediaPipe Pose Full v1 / tasks-vision 0.10.32';
const good = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.visibility ?? 0) >= .65;
const mid = (a,b) => ({ x: (a.x+b.x)/2, y: (a.y+b.y)/2 });
const dist = (a,b,aspect) => Math.hypot((a.x-b.x)*aspect, a.y-b.y);
export const mean = xs => xs.length ? xs.reduce((a,b)=>a+b,0)/xs.length : null;
export const sd = xs => xs.length > 1 ? Math.sqrt(mean(xs.map(x=>(x-mean(xs))**2))) : null;
export const nearest = (frames,t) => frames.reduce((a,b)=>!a || Math.abs(b.t-t)<Math.abs(a.t-t)?b:a, null);
export function suggestMarkers(frames) {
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
    return {address:visible[address].t,top:visible[top].t,impact:visible[returned].t,confirmed:false};
  }
  return null;
}
export function metrics(frames, markers, aspect = 16/9) {
  const result = { coverage: 0, headTravel: null, torsoChange: null, backswing: null, downswing: null, tempo: null };
  if (!frames.length) return result;
  const full = frames.filter(f=>f.poseCount!==2&&[0,11,12,23,24].every(i=>good(f.p?.[i])));
  result.coverage = full.length / frames.length;
  if (!markers?.confirmed || !(markers.address < markers.top && markers.top < markers.impact)) return result;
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
