// Experimental 2D candidate detection. This is not a trained golf classifier.
const good=p=>p&&p.visibility>=.55&&Number.isFinite(p.x)&&Number.isFinite(p.y);
function poseSample(f,wrist,aspect){
  const p=f.p;if(f.poseCount>1||![11,12,23,24,wrist].every(i=>good(p?.[i])))return null;
  const sx=(p[11].x+p[12].x)/2,sy=(p[11].y+p[12].y)/2,hx=(p[23].x+p[24].x)/2,hy=(p[23].y+p[24].y)/2;
  const scale=Math.hypot((sx-hx)*aspect,sy-hy);if(scale<.05)return null;
  return {t:f.t,x:(p[wrist].x-hx)*aspect/scale,y:(p[wrist].y-hy)/scale};
}
const continuous=window=>window.length>=4&&window.at(-1).t-window[0].t>=.35&&window.every((v,i)=>!i||v.t-window[i-1].t<=.26);
function finishBoundary(frames,impact,duration,aspect){
  const relevant=frames.filter(f=>f.t>=impact.t&&f.t<=impact.t+4);
  // The wrist visible during the backswing may become occluded at the finish.
  // Select a consistent wrist for this phase, never switch sides per frame.
  const wrist=relevant.filter(f=>good(f.p?.[15])).length>=relevant.filter(f=>good(f.p?.[16])).length?15:16;
  const raw=relevant.map(f=>poseSample(f,wrist,aspect)).filter(Boolean);
  const after=raw.map((s,i)=>{const ns=raw.slice(Math.max(0,i-1),i+2).filter(v=>Math.abs(v.t-s.t)<.2);return {...s,x:ns.reduce((a,v)=>a+v.x,0)/ns.length,y:ns.reduce((a,v)=>a+v.y,0)/ns.length};});
  const impactY=raw[0]?.t-impact.t<=.15?raw[0].y:impact.y;
  for(const s of after){
    if(s.t<impact.t+.55||s.y>impactY-.5)continue;
    // Include enough elapsed time at both 8 fps and 12 fps; a .4 s window at
    // 12 fps contains only .333 s of samples and cannot meet continuous().
    const window=after.filter(v=>v.t>=s.t&&v.t<=s.t+.45);
    if(!continuous(window))continue;
    const spread=Math.max(...window.flatMap(a=>window.map(b=>Math.hypot(a.x-b.x,a.y-b.y))));
    const travel=window.reduce((sum,v,i)=>sum+(i?Math.hypot(v.x-window[i-1].x,v.y-window[i-1].y):0),0);
    // Stability is relative to the torso. Walking after finishing should not
    // extend the clip just because the whole body is translating on screen.
    if(spread<.20&&travel<.23)return {end:Math.min(duration,s.t+.25),endReason:'settled'};
  }
  // No held pose: look for a clear raised finish followed by lowering the arms.
  // This is an estimate, exposed as needing review instead of silently padding
  // until the golfer stops walking. Require sustained lowering and no gaps.
  for(const s of after){
    if(s.t<impact.t+.7||s.y>impactY-.65)continue;
    if(after.some(v=>Math.abs(v.t-s.t)<.2&&v.y<s.y-.06))continue;
    const window=after.filter(v=>v.t>=s.t&&v.t<=s.t+.75);
    if(!continuous(window)||window.some((v,i)=>i&&v.y<window[i-1].y-.12))continue;
    const lowered=window.filter(v=>v.y>s.y+.4);
    if(lowered.length<3||lowered.at(-1).t-lowered[0].t<.2)continue;
    if(Math.max(...window.map(v=>Math.abs(v.x-s.x)))>.35)continue;
    return {end:Math.min(duration,s.t+.25),endReason:'lowering'};
  }
  return {end:Math.min(duration,impact.t+4.6),endReason:'review'};
}
export function detectSwingRanges(frames,duration,aspect=16/9){
  if(!frames.length||!Number.isFinite(duration)||duration<=0||!Number.isFinite(aspect)||aspect<=0)return [];
  // Track each wrist independently. Visibility across a long recording must
  // not decide which wrist is usable in a particular swing. Never splice two
  // anatomical tracks together to bridge occlusion.
  const found=[15,16].flatMap(wrist=>detectTrack(frames,duration,aspect,wrist));
  const ranked=found.sort((a,b)=>(a.startReason==='clipped')-(b.startReason==='clipped')||b.quality-a.quality);
  const unique=[];
  for(const candidate of ranked){
    if(unique.some(r=>Math.abs(r.top-candidate.top)<.75||Math.min(r.impact,candidate.impact)-Math.max(r.top,candidate.top)>0))continue;
    unique.push(candidate);
  }
  return unique.sort((a,b)=>a.start-b.start).map(({quality,...range})=>range);
}
function detectTrack(frames,duration,aspect,wrist){
  const samples=frames.map(f=>poseSample(f,wrist,aspect));
  const visible=samples.filter(Boolean);if(visible.length<10)return [];
  const smooth=visible.map((s,i)=>{const ns=visible.slice(Math.max(0,i-1),i+2).filter(v=>Math.abs(v.t-s.t)<.3);return {...s,y:ns.reduce((a,v)=>a+v.y,0)/ns.length};});
  const candidates=[];let skipUntil=-1;
  for(let i=2;i<smooth.length-2;i++){
    const top=smooth[i];if(top.t<skipUntil||top.y>-.18)continue;
    if(smooth.some(s=>Math.abs(s.t-top.t)<=.25&&s.y<top.y-.015))continue;
    let plateau=i;while(plateau>0&&smooth[plateau].t-smooth[plateau-1].t<=.26&&Math.abs(smooth[plateau-1].y-top.y)<.03)plateau--;
    if(top.t-smooth[plateau].t>.35)continue;
    // A held finish is not a new backswing apex: require movement on both sides.
    if(!smooth.some(s=>s.t<top.t&&s.t>=top.t-2&&s.y>top.y+.12)||!smooth.some(s=>s.t>top.t&&s.t<=top.t+2&&s.y>top.y+.12))continue;
    let before=smooth.filter(s=>s.t>=top.t-8&&s.t<=top.t-.12&&s.y>top.y+.55&&s.y>-.4).at(-1);
    const impact=smooth.find(s=>s.t>=top.t+.12&&s.t<=top.t+4&&s.y>top.y+.5&&s.y>-.4);
    let startReason='detected';
    // A recording already in motion has no observable address. Keep it as a
    // review candidate starting at the file boundary, not an invented start.
    if(!before&&smooth[0].t<=.25&&top.t<=2&&smooth[0].y>top.y+.25){before=smooth[0];startReason='clipped';}
    if(!before||!impact)continue;
    const span=samples.filter((s,j)=>frames[j].t>=before.t&&frames[j].t<=impact.t);
    const observed=span.filter(Boolean);
    if(observed.length/span.length<.75||observed.some((s,j)=>j&&s.t-observed[j-1].t>.4))continue;
    const {end,endReason}=finishBoundary(frames,impact,duration,aspect);
    // Slow motion needs more lead-in than a fixed .75 s, otherwise the low
    // wrist crossing can be well after takeaway. Preserve ordinary padding.
    const leadIn=Math.max(.75,(top.t-before.t)*.8);
    const start=startReason==='clipped'?0:Math.max(0,before.t-leadIn);
    if(end-start<.8||end-start>20)continue;
    candidates.push({start:+start.toFixed(2),end:+end.toFixed(2),top:+top.t.toFixed(2),impact:impact.t,startReason,endReason,quality:observed.length/span.length});
    // A long held finish followed by arm lowering is not another backswing.
    skipUntil=smooth.find(s=>s.t>=end&&s.y>-.3)?.t??duration;
  }
  return candidates;
}
