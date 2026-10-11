const {test}=require('node:test'),assert=require('node:assert/strict');
test('automatic import saves complete disjoint swings, defers uncertainty and never substitutes the full source',async()=>{
  const {automaticImportPlan:plan}=await import('../renderer/auto-import.mjs');
  const ranges=[{start:1,end:5,startReason:'detected',endReason:'settled'},{start:7,end:11,startReason:'detected',endReason:'lowering'}];
  assert.equal(plan(ranges,20).save,true);
  for(const r of [[],[{...ranges[0],startReason:'clipped'}],[{...ranges[0],endReason:'review'}],[ranges[0],{...ranges[1],start:4}],[{...ranges[0],start:NaN}],[{...ranges[0],end:21}]]){assert.equal(plan(r,20).save,false);assert.ok(plan(r,20).reason);}
  assert.equal(plan(ranges,181).save,false);
});
