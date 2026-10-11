const {test}=require('node:test'),assert=require('node:assert/strict');
test('automatic import saves complete disjoint swings, defers uncertainty and never substitutes the full source',async()=>{
  const {automaticImportPlan:plan}=await import('../renderer/auto-import.mjs');
  const ranges=[{start:1,end:5,startReason:'detected',endReason:'settled'},{start:7,end:11,startReason:'detected',endReason:'lowering'}];
  assert.equal(plan(ranges,20).save,true);
  for(const r of [[],[{...ranges[0],startReason:'clipped'}],[{...ranges[0],endReason:'review'}],[ranges[0],{...ranges[1],start:4}],[{...ranges[0],start:NaN}],[{...ranges[0],end:21}]]){assert.equal(plan(r,20).save,false);assert.ok(plan(r,20).reason);}
  assert.equal(plan(ranges,181).save,false);
});
test('automatic plan decisions are unchanged when candidates carry full detection evidence',async()=>{
  const {automaticImportPlan:plan}=await import('../renderer/auto-import.mjs');
  const full=[{start:1,end:5,before:1.6,top:2.8,impact:3.4,startReason:'detected',endReason:'settled',quality:.93,wrist:15},{start:7,end:11,before:7.6,top:8.8,impact:9.4,startReason:'detected',endReason:'lowering',quality:.88,wrist:16}];
  assert.equal(plan(full,20).save,true);
  assert.equal(plan([{...full[0],startReason:'clipped'}],20).save,false);
  assert.equal(plan([{...full[0],endReason:'review'}],20).save,false);
});
