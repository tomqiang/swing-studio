const {test}=require('node:test'),assert=require('node:assert/strict');
const load=()=>import('../renderer/hogan-rules.mjs');
function sample(knee=158,elbow=172){
  const frames=Array.from({length:91},(_,i)=>{
    const p=Array.from({length:33},()=>({x:.5,y:.5,visibility:1}));
    const set=(id,x,y)=>Object.assign(p[id],{x,y});
    set(11,.48,.25);set(12,.52,.25);set(23,.48,.5);set(24,.52,.5);
    for(const [hip,k,a]of [[23,25,27],[24,26,28]]){set(k,p[hip].x,.65);const bend=(180-knee)*Math.PI/180;set(a,p[k].x+Math.sin(bend)*.15,.65+Math.cos(bend)*.15);}
    for(const [s,e,w,deg]of [[11,13,15,elbow],[12,14,16,125]]){set(e,p[s].x,.4);const bend=(180-deg)*Math.PI/180;set(w,p[e].x+Math.sin(bend)*.13,.4+Math.cos(bend)*.13);}
    return {t:i/30,p,poseCount:1};
  });
  return {angle:'side',club:'7号铁',analysis:{frames,aspect:1,markers:{address:.3,top:1.5,impact:2.2,confirmed:true},hoganLeadSide:'screen-left'}};
}
test('Hogan checks expose evidence, distinguish sources, never alter saved metrics',async()=>{
  const {hoganChecks}=await load(),v=sample(),before=JSON.stringify(v),r=hoganChecks(v);
  assert.equal(r.cards.length,5);assert.equal(r.cards[0].status,'observed');assert.equal(r.cards[1].status,'observed');
  assert.match(r.cards[0].observation,/158.0°/);assert.match(r.cards[1].observation,/172.0°/);
  assert.ok(r.cards.every(c=>c.source&&c.chapter&&c.advice&&c.moments.length));assert.equal(JSON.stringify(v),before);
  assert.ok(r.cards.slice(2).every(c=>c.status==='unavailable'));assert.match(r.cards[0].method,/不是书中标准/);
});
test('near straight knees and visibly bent lead elbow get review, not diagnoses',async()=>{
  const {hoganChecks}=await load(),r=hoganChecks(sample(178,130));assert.equal(r.cards[0].status,'review');assert.equal(r.cards[1].status,'review');
});
test('unknown lead arm and wrong camera angle cannot produce a pass',async()=>{
  const {hoganChecks}=await load(),v=sample();delete v.analysis.hoganLeadSide;assert.equal(hoganChecks(v).cards[1].status,'unavailable');
  for(const view of ['face','unknown','other']){v.angle=view;assert.equal(hoganChecks(v).cards[0].status,'unavailable');}
});
test('unconfirmed markers remain previews, invalid ordering has no report',async()=>{
  const {hoganChecks}=await load(),v=sample();v.analysis.markers.confirmed=false;assert.ok(hoganChecks(v).cards.slice(0,2).every(c=>c.status==='preview'));
  v.analysis.markers.top=null;assert.deepEqual(hoganChecks(v).cards,[]);assert.deepEqual(hoganChecks({}).cards,[]);
});
test('occlusion, extra people, bad sampling and jitter block measurements',async()=>{
  const {hoganChecks}=await load();
  for(const change of [v=>v.analysis.frames.forEach(f=>f.poseCount=2),v=>v.analysis.frames.forEach(f=>f.p.forEach(p=>p.visibility=.3)),v=>v.analysis.frames=v.analysis.frames.filter((_,i)=>i%10===0),v=>v.analysis.frames.forEach((f,i)=>{f.p[25].x+=i%2?.15:0;f.p[26].x+=i%2?.15:0;f.p[13].x+=i%2?.15:0;})]){
    const v=sample();change(v);assert.ok(hoganChecks(v).cards.slice(0,2).every(c=>c.status==='unavailable'));
  }
});
test('camera label does not override front-facing geometry',async()=>{
  const {hoganChecks}=await load(),v=sample();v.analysis.frames.forEach(f=>{f.p[11].x=.3;f.p[12].x=.7;});assert.equal(hoganChecks(v).cards[0].status,'unavailable');
});
test('screen-side selection handles mirrored video and preserves aspect-correct angles',async()=>{
  const {hoganChecks}=await load(),v=sample();v.analysis.frames.forEach(f=>f.p.forEach(p=>p.x=1-p.x));v.analysis.hoganLeadSide='screen-right';
  assert.match(hoganChecks(v).cards[1].observation,/172.0°/);
  v.analysis.frames.forEach(f=>f.p.forEach(p=>p.x/=2));v.analysis.aspect=2;assert.match(hoganChecks(v).cards[1].observation,/172.0°/);
});
test('overlapping shoulders prevent anatomical identity guess',async()=>{
  const {hoganChecks}=await load(),v=sample();v.analysis.frames.forEach(f=>f.p[12].x=f.p[11].x);assert.equal(hoganChecks(v).cards[1].status,'unavailable');
});
