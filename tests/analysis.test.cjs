const { test }=require('node:test');
const assert=require('node:assert/strict');
const load=()=>import('../renderer/analysis.mjs');
function frames(){return Array.from({length:61},(_,i)=>({t:i/30,p:Array.from({length:33},(_,j)=>({x:j===0?.5+i*.001:.5,y:[11,12].includes(j)?.3:[23,24].includes(j)?.6:.2,visibility:1}))}));}
test('measurement uses confirmed stages and aspect-corrected screen coordinates',async()=>{const {metrics}=await load();const f=frames(),m={address:0,top:1,impact:2,confirmed:true};assert.equal(metrics(f,{...m,confirmed:false}).tempo,null);assert.equal(metrics(f,m,1).tempo,1);assert.ok(Math.abs(metrics(f,m,1).headTravel-20)<.001);assert.ok(Math.abs(metrics(f,m,2).headTravel-40)<.001);});
test('occlusion, missing bodies and timing errors produce no invented scores',async()=>{const {metrics,suggestMarkers}=await load();assert.equal(metrics([],{}).headTravel,null);assert.equal(suggestMarkers(frames()),null);const f=frames();for(let i=15;i<40;i++)f[i].p=[];assert.equal(metrics(f,{address:0,top:1,impact:2,confirmed:true}).headTravel,null);assert.equal(metrics(frames(),{address:1,top:0,impact:2,confirmed:true}).tempo,null);});
test('trend cohorts exclude different users, angles, clubs, setups, versions and unconfirmed analyses',async()=>{const {progressSummary}=await load();const ref={id:'1',user_id:'a',angle:'face',club:'7',setup:'same',created:'2026-10-01',captured_at:'2026-10-01',analysis:{version:'0.1',markers:{confirmed:true},metrics:{tempo:3}}};const list=Array.from({length:6},(_,i)=>({...ref,id:String(i),created:`2026-10-0${i+1}`,captured_at:`2026-10-0${i+1}`,analysis:{...ref.analysis,metrics:{tempo:i<3?2+i*.5:3}}}));assert.equal(progressSummary(list,ref).enough,true);for(const override of [{user_id:'b'},{angle:'dtl'},{club:'9'},{setup:'new'},{analysis:{...ref.analysis,version:'2'}},{analysis:{...ref.analysis,markers:{confirmed:false}}}])assert.equal(progressSummary([...list.slice(0,5),{...ref,...override}],ref).enough,false);assert.ok(progressSummary(list,ref).recentSD<progressSummary(list,ref).earlySD);});
test('reference videos never count toward personal progress',async()=>{const {progressSummary}=await load();const reference={user_id:'a',club:'7',angle:'face',setup:'home',is_reference:1,analysis:{version:'0.1',markers:{confirmed:true},metrics:{tempo:3}}};assert.equal(progressSummary(Array(8).fill(reference),reference).count,0);});
test('unknown capture dates or ambiguous camera angles cannot imply chronological progress',async()=>{const {progressSummary}=await load();const reference={user_id:'a',club:'7',angle:'face',setup:'home',analysis:{version:'0.1',markers:{confirmed:true},metrics:{tempo:3}}};assert.equal(progressSummary(Array(8).fill(reference),reference).count,0);const ambiguous={...reference,angle:'unknown',captured_at:'2026-09-01'};assert.equal(progressSummary(Array(8).fill(ambiguous),ambiguous).count,0);});
test('new unanalyzed upload does not hide previously measured progress',async()=>{const {progressSummary,ANALYSIS_VERSION}=await load();const reference={user_id:'a',club:'7',angle:'face',setup:'home',analysis:null};const videos=Array.from({length:6},(_,i)=>({...reference,created:`2026-10-0${i+1}`,captured_at:`2026-10-0${i+1}`,analysis:{version:ANALYSIS_VERSION,markers:{confirmed:true},metrics:{tempo:3}}}));assert.equal(progressSummary(videos,reference).count,6);});
test('apex candidate tolerates one occluded wrist and ignores a higher follow-through',async()=>{const {suggestMarkers}=await load();const f=Array.from({length:120},(_,i)=>{const t=i/30;const y=t<.5?.65:t<1.5?.65-(t-.5)*.35:t<2?.3+(t-1.5)*.7:.65-(t-2)*.3;const p=Array.from({length:33},()=>({x:.5,y:.4,visibility:1}));p[15]={x:.5,y,visibility:1};p[16]={x:.5,y,visibility:.1};return{t,p};});const m=suggestMarkers(f);assert.ok(m);assert.ok(m.top>1.3&&m.top<1.7);assert.ok(m.impact>1.8&&m.impact<2.2);assert.equal(m.confirmed,false);});

// --- Task 2: freeze duration & time baseline --------------------------------
// Synthetic swing in "real" seconds, optionally stretched by mediaScale
// (8 = 240 fps slow motion stored/played as a 30 fps timeline).
function swingFrames({walkUntil=.5,address=3.8,top=4.3,impact=4.6,mediaScale=1,gap=null}={}){
  // The analysis sampler always walks a 1/30s grid in media time; slow motion
  // stretches the content (mediaScale), not the sampling step.
  const step=1/30,end=(impact+.4)*mediaScale,frames=[];
  for(let i=0;i*step<=end+1e-9;i++){
    const mt=i*step,t=mt/mediaScale;
    if(gap&&t>gap[0]&&t<gap[1])continue;
    const off=t<walkUntil?(t-walkUntil)*.6:0;
    const wy=t<=address?.55:t<=top?.55-(t-address)/(top-address)*.35:.2+(t-top)/(impact-top)*.35;
    const p=Array.from({length:33},(_,j)=>({x:.5+off,y:j===0?.25:[11,12].includes(j)?.3:[23,24].includes(j)?.6:[15,16].includes(j)?wy:.4,visibility:1}));
    frames.push({t:mt,p});
  }
  return frames;
}
const REAL={sourceFps:30,slowMotionFactor:1,basis:'user_confirmed',timingQuality:'real_time'};
test('freeze: walk in, settle, then takeaway measures settledAt and real freeze duration',async()=>{
  const {detectSettled,metrics}=await load();
  const f=swingFrames({});
  const detected=detectSettled(f,3.8,1);
  assert.ok(Math.abs(detected.settledAt-.5)<=.07,`settledAt=${detected.settledAt}`);
  const m=metrics(f,{address:3.8,top:4.3,impact:4.6,confirmed:true},1,REAL);
  assert.ok(Math.abs(m.freezeDuration-3.3)<=.07,`freeze=${m.freezeDuration}`);
  assert.equal(m.freezeReason,null);
  assert.ok(m.tempo!=null&&m.headTravel!=null);
});
test('freeze: clip that starts already settled is truncated, never timed from clip start',async()=>{
  const {detectSettled,metrics}=await load();
  const f=swingFrames({walkUntil:0,address:2,top:2.5,impact:2.8});
  assert.equal(detectSettled(f,2,1).reason,'CLIP_STARTS_DURING_SETTLE');
  const m=metrics(f,{address:2,top:2.5,impact:2.8,confirmed:true},1,REAL);
  assert.equal(m.freezeDuration,null);assert.equal(m.freezeReason,'CLIP_STARTS_DURING_SETTLE');
});
test('freeze: short stillness, pose gap, continuous motion and bad order each give their own reason',async()=>{
  const {detectSettled,metrics}=await load();
  assert.equal(detectSettled(swingFrames({walkUntil:3.5}),3.8,1).reason,'INSUFFICIENT_PREROLL');
  assert.equal(detectSettled(swingFrames({gap:[1.5,1.85]}),3.8,1).reason,'POSE_GAP');
  assert.equal(detectSettled(swingFrames({walkUntil:3.8}),3.8,1).reason,'NO_SETTLED_WINDOW');
  const f=swingFrames({});
  const bad=metrics(f,{address:3.8,top:4.3,impact:4.6,confirmed:true,settledAt:3.9,settledSource:'manual'},1,REAL);
  assert.equal(bad.freezeDuration,null);assert.equal(bad.freezeReason,'ORDER_INVALID');
});
test('freeze: unconfirmed markers stay out of formal metrics; manual settledAt survives an address correction',async()=>{
  const {metrics}=await load();
  const f=swingFrames({});
  const un=metrics(f,{address:3.8,top:4.3,impact:4.6,confirmed:false},1,REAL);
  assert.equal(un.freezeDuration,null);assert.equal(un.freezeReason,'MARKERS_UNCONFIRMED');assert.equal(un.tempo,null);
  const corrected=metrics(f,{address:3.9,top:4.4,impact:4.7,confirmed:true,settledAt:.5,settledSource:'manual'},1,REAL);
  assert.ok(Math.abs(corrected.freezeDuration-3.4)<=.07,`freeze=${corrected.freezeDuration}`);
});
test('freeze: confirmed 8x slow motion converts media span to real seconds; unknown factor refuses',async()=>{
  const {metrics,captureTimingFromChoice}=await load();
  const f=swingFrames({mediaScale:8});
  const slow=captureTimingFromChoice('slow8',240);
  assert.equal(slow.timingQuality,'slow_motion_corrected');assert.equal(slow.slowMotionFactor,8);
  const m=metrics(f,{address:30.4,top:34.4,impact:36.8,confirmed:true},1,slow);
  assert.ok(Math.abs(m.freezeDuration-3.3)<=.1,`freeze=${m.freezeDuration}`);
  const unknown=metrics(swingFrames({}),{address:3.8,top:4.3,impact:4.6,confirmed:true},1,{sourceFps:30,slowMotionFactor:null,basis:'unknown',timingQuality:'media_time_only'});
  assert.equal(unknown.freezeDuration,null);assert.equal(unknown.freezeReason,'TIMEBASE_UNKNOWN');
  const absent=metrics(swingFrames({}),{address:3.8,top:4.3,impact:4.6,confirmed:true},1);
  assert.equal(absent.freezeDuration,null);assert.equal(absent.freezeReason,'TIMEBASE_UNKNOWN');
  // Unknown timebase must not erase the other, ratio-based metrics.
  assert.ok(unknown.tempo!=null);
});
test('freeze baseline requires both sides confirmed with a real-time baseline',async()=>{
  const {freezeBaseline,freezeComparable}=await load();
  const mk=(id,ct,freeze,captured_at)=>({id,user_id:'a',angle:'face',club:'7',setup:'home',captured_at,source_start:0,analysis:{version:'0.1.0',markers:{confirmed:true},metrics:{freezeDuration:freeze},captureTiming:ct}});
  const ref=mk('cur',REAL,3.3,'2026-10-10');
  const history=[mk('h1',REAL,3.0,'2026-10-01'),mk('h2',REAL,3.2,'2026-10-02'),mk('h3',REAL,3.4,'2026-10-03')];
  const baseline=freezeBaseline([...history,ref],ref);
  assert.equal(baseline.count,3);assert.ok(Math.abs(baseline.median-3.2)<1e-9);
  const mediaOnly={sourceFps:30,slowMotionFactor:null,basis:'unknown',timingQuality:'media_time_only'};
  assert.equal(freezeBaseline([...history.slice(0,2),mk('h3',mediaOnly,3.4,'2026-10-03'),ref],ref),null);
  assert.equal(freezeBaseline(history,mk('cur',mediaOnly,3.3,'2026-10-10')),null);
  assert.equal(freezeComparable(mk('x',REAL,3,'2026-10-01'),{...mk('y',REAL,3,'2026-10-02'),analysis:{version:'0.1.0',markers:{confirmed:false},metrics:{freezeDuration:3},captureTiming:REAL}}),false);
});
test('settled config is versioned and suggested markers carry settled provenance',async()=>{
  const {SETTLED_CONFIG,suggestMarkers}=await load();
  assert.equal(typeof SETTLED_CONFIG.version,'string');assert.ok(SETTLED_CONFIG.version.length>0);
  assert.ok(SETTLED_CONFIG.minStillDuration>0&&SETTLED_CONFIG.maxWindowDisplacement>0&&SETTLED_CONFIG.maxGap>0);
  const f=Array.from({length:120},(_,i)=>{const t=i/30;const y=t<.5?.65:t<1.5?.65-(t-.5)*.35:t<2?.3+(t-1.5)*.7:.65-(t-2)*.3;const p=Array.from({length:33},()=>({x:.5,y:.4,visibility:1}));p[15]={x:.5,y,visibility:1};p[16]={x:.5,y,visibility:.1};return{t,p};});
  const m=suggestMarkers(f);
  assert.ok('settledAt' in m);assert.equal(m.settledSource,'auto');
});
test('vertical rise is signed, separate from sideways travel, scale-relative and absent without evidence',async()=>{
  const {verticalRise,metrics}=await import('../renderer/analysis.mjs');
  const body=(t,dx,dy,extra={})=>({t,poseCount:1,p:Array.from({length:33},(_,j)=>({x:.5+dx,y:([11,12].includes(j)?.3:[23,24].includes(j)?.5:.2)+dy,visibility:1})),...extra});
  const markers={address:1,top:2,impact:2.5,confirmed:true};
  const at=(t,top,impact,x)=>body(t,x*Math.min(1,Math.max(0,t-1)),t<=1?0:t<=2.15?top*Math.min(1,(t-1)/.8):impact);
  const make=(top,impact,x=0)=>Array.from({length:91},(_,i)=>at(i/30,top,impact,x));
  const near=(a,b)=>assert.ok(Math.abs(a-b)<.2,`${a} vs ${b}`);
  const up=verticalRise(make(-.02,-.03,.1),markers);near(up.bodyRiseTop,10);near(up.headRiseTop,10);near(up.bodyRiseImpact,15);
  near(verticalRise(make(.02,0),markers).bodyRiseTop,-10);
  const sideways=metrics(make(0,0,.1),markers);near(sideways.bodyRiseTop,0);assert.ok(sideways.headTravel>40);
  // One bad keypoint frame at the top does not decide the value.
  const jitter=make(-.02,-.03);for(const p of jitter[60].p)p.y-=.2;near(verticalRise(jitter,markers).bodyRiseTop,10);
  const hidden=make(-.02,-.03);for(const f of hidden)if(Math.abs(f.t-2)<=.11)f.p[23].visibility=.1;
  assert.equal(verticalRise(hidden,markers).bodyRiseTop,null);assert.equal(verticalRise(make(0,0),{address:2,top:1,impact:3}).bodyRiseTop,null);
  assert.equal(metrics(make(-.02,-.03),{...markers,confirmed:false}).bodyRiseTop,null);
});
