const {test}=require('node:test'),assert=require('node:assert/strict');
function frames(width=.2,hip=.14){return Array.from({length:7},(_,i)=>{const p=Array.from({length:33},()=>({x:.5,y:.2,visibility:1}));p[11]={x:.5+width/2,y:.3,visibility:1};p[12]={x:.5-width/2,y:.3,visibility:1};p[23]={x:.5+hip/2,y:.6,visibility:1};p[24]={x:.5-hip/2,y:.6,visibility:1};return {t:i/10,p,poseCount:1};});}
test('view detection distinguishes clear front and side while abstaining on ambiguous views',async()=>{
  const {detectView}=await import('../renderer/view-detection.mjs');
  assert.equal(detectView(frames(),1).angle,'face');assert.equal(detectView(frames(.06,.04),1).angle,'side');
  assert.equal(detectView(frames(.14,.11),1).angle,'other');
  assert.equal(detectView(frames().map(f=>({...f,poseCount:2})),1).angle,'unknown');
  assert.equal(detectView([],1).angle,'unknown');assert.equal(detectView(frames().map(f=>({...f,p:[]})),1).angle,'unknown');
});
test('classifies only the address window, handles aspect, and does not promote side to target-line',async()=>{
  const {detectView}=await import('../renderer/view-detection.mjs');const f=frames(.06,.04);
  const later=frames().map(v=>({...v,t:v.t+1}));assert.equal(detectView([...f,...later],1).angle,'side');
  assert.equal(detectView([...f,...later],1,{start:1,end:1.65}).angle,'face');
  const squeezed=frames().map(f=>({...f,p:f.p.map(p=>({...p,x:(p.x-.5)/2+.5}))}));assert.equal(detectView(squeezed,2).angle,'face');
});
