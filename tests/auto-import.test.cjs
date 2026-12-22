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
test('reliable swings are kept and only the uncertain ones are held, each with its own reason',async()=>{
  const {automaticImportPlan:plan,alreadySaved}=await import('../renderer/auto-import.mjs');
  const ok=(start,end)=>({start,end,startReason:'detected',endReason:'settled'});
  const mixed=plan([ok(1,5),{...ok(8,12),endReason:'review'},ok(20,24)],30);
  assert.equal(mixed.save,false);assert.equal(mixed.partial,true);assert.deepEqual(mixed.keep,[0,2]);assert.deepEqual(mixed.hold.map(h=>h.index),[1]);assert.match(mixed.reason,/已自动保存 2 杆.*1 杆需要核对.*第 2 段.*收杆/);
  // Both sides of an overlap are held, even when a third swing is fine.
  const overlap=plan([ok(1,5),ok(4,9),ok(20,24)],30);assert.deepEqual(overlap.keep,[2]);assert.deepEqual(overlap.hold.map(h=>h.index),[0,1]);
  assert.deepEqual(plan([{...ok(0,4),startReason:'clipped'},ok(3,8)],30).keep,[]);
  assert.equal(plan([ok(1,5),ok(8,12)],181).partial,false);assert.equal(plan([ok(1,5),{...ok(8,12),end:NaN}],30).partial,true);
  assert.equal(alreadySaved(ok(1.2,5.1),[{start:1,end:5}]),true);assert.equal(alreadySaved(ok(4.9,9),[{start:1,end:5}]),false);assert.equal(alreadySaved(ok(1,5),undefined),false);
});
