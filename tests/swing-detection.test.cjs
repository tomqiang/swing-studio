const {test}=require('node:test'),assert=require('node:assert/strict');
function frame(t,y,visibility=1){const p=Array.from({length:33},()=>({x:.5,y:.5,visibility}));p[11]={x:.4,y:.35,visibility};p[12]={x:.6,y:.35,visibility};p[23]={x:.45,y:.65,visibility};p[24]={x:.55,y:.65,visibility};p[15]=p[16]={x:.5,y,visibility};return {t,p};}
function swing(t,offset){const x=t-offset;if(x<0||x>4.5)return .7;if(x<1)return .7-.5*x;if(x<1.5)return .2+(x-1);if(x<2.5)return .7-.5*(x-1.5);return .2;}
test('finds multiple swing candidates with padding, but rejects stillness and occlusion',async()=>{
  const {detectSwingRanges}=await import('../renderer/swing-detection.mjs');
  const frames=Array.from({length:160},(_,i)=>{const t=i/8;return frame(t,t<10?swing(t,2):swing(t,12));});
  const found=detectSwingRanges(frames,20,16/9);assert.equal(found.length,2);assert.ok(found[0].start<2.5&&found[0].end>4.5);assert.ok(found[1].start>10&&found[1].end<=20);
  assert.deepEqual(detectSwingRanges(frames.map(f=>frame(f.t,.7)),20),[]);
  assert.deepEqual(detectSwingRanges(frames.map(f=>frame(f.t,f.p[15].y,.2)),20),[]);
});

test('cuts near the beginning of a held finish, preserving the existing start',async()=>{
  const {detectSwingRanges}=await import('../renderer/swing-detection.mjs');
  const frames=Array.from({length:160},(_,i)=>{const t=i/8;return frame(t,t>=4.5?.2:swing(t,2));});
  const found=detectSwingRanges(frames,20,1);
  assert.equal(found.length,1);assert.equal(found[0].endReason,'settled');
  assert.equal(found[0].start,1.5);assert.ok(found[0].end>=4.5&&found[0].end<=5,'keep full follow-through without the long hold');
});

test('does not treat occluded or continuously moving follow-through as a stable finish',async()=>{
  const {detectSwingRanges}=await import('../renderer/swing-detection.mjs');
  const frames=Array.from({length:96},(_,i)=>{const t=i/8;return frame(t,swing(t,2),t>=4.25?.1:1);});
  assert.equal(detectSwingRanges(frames,12,1)[0].endReason,'review');
  const moving=frames.map(f=>{const v=frame(f.t,swing(f.t,2));if(f.t>3.5)v.p[15].x=v.p[16].x=.5+(f.t-3.5)*.4;return v;});
  assert.equal(detectSwingRanges(moving,12,1)[0].endReason,'review');
});

test('walking after follow-through does not extend a torso-relative held finish',async()=>{
  const {detectSwingRanges}=await import('../renderer/swing-detection.mjs');
  const frames=Array.from({length:96},(_,i)=>{const t=i/8,f=frame(t,t>=4.5?.2:swing(t,2));if(t>=4.5)f.p=f.p.map(p=>({...p,x:p.x+(t-4.5)*.25}));return f;});
  const [range]=detectSwingRanges(frames,12,1);assert.equal(range.endReason,'settled');assert.ok(range.end>=4.5&&range.end<=5);assert.equal(range.start,1.5);
});

test('uses the visible finish wrist if the backswing wrist is occluded',async()=>{
  const {detectSwingRanges}=await import('../renderer/swing-detection.mjs');
  const frames=Array.from({length:96},(_,i)=>{const t=i/8,f=frame(t,t>=4.5?.2:swing(t,2));f.p[15]={...f.p[15],visibility:t>=3.7&&t<6?.1:1};f.p[16]={...f.p[16],visibility:t<3.7?.1:1};return f;});
  const [range]=detectSwingRanges(frames,12,1);assert.equal(range.endReason,'settled');assert.ok(range.end<=5);
});

test('estimates the finish before sustained arm lowering without labelling it a held pose',async()=>{
  const {detectSwingRanges}=await import('../renderer/swing-detection.mjs');
  const frames=Array.from({length:80},(_,i)=>{const t=i/8;return frame(t,t<4.5?swing(t,2):Math.min(.7,.2+(t-4.5)*.35));});
  const [range]=detectSwingRanges(frames,10,1);assert.equal(range.endReason,'lowering');assert.ok(range.end>=4.4&&range.end<=5);assert.equal(range.start,1.5);
});

test('detects both swings when the visible wrist changes between them and deduplicates two visible wrists',async()=>{
  const {detectSwingRanges}=await import('../renderer/swing-detection.mjs');
  const frames=Array.from({length:240},(_,i)=>{const t=i/12,f=frame(t,t<10?swing(t,2):swing(t,12));f.p[15]={...f.p[15],visibility:t<9?1:.1};f.p[16]={...f.p[16],visibility:t>=9?1:.1};return f;});
  const ranges=detectSwingRanges(frames,20,1);assert.equal(ranges.length,2);assert.ok(ranges[0].start<2&&ranges[1].start>10);
  frames.forEach(f=>{f.p[15].visibility=f.p[16].visibility=1;});assert.equal(detectSwingRanges(frames,20,1).length,2);
});
test('keeps an address before a pause at the top and a slow-motion backswing',async()=>{
  const {detectSwingRanges}=await import('../renderer/swing-detection.mjs');
  const paused=Array.from({length:144},(_,i)=>{const t=i/12;return frame(t,t<3?swing(t,2):t<4.25?.2:t<4.75?.2+(t-4.25):t<5.75?.7-.5*(t-4.75):.2);});
  const r=detectSwingRanges(paused,12,1);assert.equal(r.length,1);assert.ok(r[0].start<2);assert.ok(r[0].end>5.5);
  const slow=Array.from({length:240},(_,i)=>{const t=i/12;return frame(t,swing(t/3,1));});
  const s=detectSwingRanges(slow,20,1);assert.equal(s.length,1);assert.ok(s[0].start<=3,'preserve the actual beginning of the slow backswing');assert.ok(s[0].top>5&&s[0].top<7);
});
test('short preparation is found but a missing beginning is labelled incomplete',async()=>{
  const {detectSwingRanges}=await import('../renderer/swing-detection.mjs');
  const full=Array.from({length:72},(_,i)=>{const t=i/12;return frame(t,t>2.6?.2:swing(t,.1));});
  const r=detectSwingRanges(full,6,1);assert.equal(r.length,1);assert.equal(r[0].start,0);assert.equal(r[0].startReason,'detected');assert.equal(r[0].endReason,'settled');assert.ok(r[0].end<3.2);
  const partial=full.filter(f=>f.t>=.75).map(f=>({...f,t:f.t-.75}));
  const p=detectSwingRanges(partial,5.25,1);assert.equal(p.length,1);assert.equal(p[0].start,0);assert.equal(p[0].startReason,'clipped');
});
test('does not bridge long missing poses, multiple people, or treat a held finish as another swing',async()=>{
  const {detectSwingRanges}=await import('../renderer/swing-detection.mjs');
  const frames=Array.from({length:180},(_,i)=>{const t=i/12;return frame(t,t>=4.5&&t<8?.2:swing(t,2));});
  assert.equal(detectSwingRanges(frames,15,1).length,1);
  assert.deepEqual(detectSwingRanges(frames.map(f=>({...f,poseCount:2})),15,1),[]);
  assert.deepEqual(detectSwingRanges(frames.map(f=>f.t>=2.5&&f.t<=3.2?frame(f.t,.3,.1):f),15,1),[]);
});
test('candidates keep full detection evidence and the exported config holds the thresholds in use',async()=>{
  const {detectSwingRanges,DETECTION_VERSION,DETECTION_CONFIG}=await import('../renderer/swing-detection.mjs');
  assert.ok(typeof DETECTION_VERSION==='string'&&DETECTION_VERSION.length>0);
  // Spot-check the gathered constants against the values the detector ran
  // with before Task 1; any drift here means behaviour was changed, not gathered.
  assert.equal(DETECTION_CONFIG.pose.minVisibility,.55);
  assert.equal(DETECTION_CONFIG.pose.minScale,.05);
  assert.equal(DETECTION_CONFIG.quality.minCoverage,.75);
  assert.equal(DETECTION_CONFIG.quality.maxGap,.4);
  assert.equal(DETECTION_CONFIG.leadIn.min,.75);
  assert.equal(DETECTION_CONFIG.leadIn.backswingFactor,.8);
  assert.equal(DETECTION_CONFIG.finish.settled.maxSpread,.20);
  assert.equal(DETECTION_CONFIG.finish.lowering.minRise,.65);
  assert.equal(DETECTION_CONFIG.apex.maxY,-.18);
  const frames=Array.from({length:160},(_,i)=>{const t=i/8;return frame(t,t>=4.5?.2:swing(t,2));});
  const [range]=detectSwingRanges(frames,20,1);
  for(const key of ['start','end','before','top','impact','startReason','endReason','quality','wrist'])assert.ok(key in range,'missing candidate field '+key);
  assert.ok(range.quality>=.75&&range.quality<=1);
  assert.ok([15,16].includes(range.wrist));
  assert.ok(range.before<range.top&&range.top<range.impact);
  assert.equal(range.endReason,'settled');
});
