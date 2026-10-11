const {test}=require('node:test'),assert=require('node:assert/strict');
const load=()=>import('../renderer/clip-preroll.mjs');
const range={start:4.25,end:8,before:5,startReason:'address',endReason:'settled',top:6,impact:7};
test('preroll extends final start and preserves raw detector boundaries and events',async()=>{
  const {withPreroll}=await load(),r=withPreroll(range);assert.equal(r.start,3.5);assert.equal(r.detected.start,4.25);assert.equal(r.top,6);assert.equal(r.impact,7);assert.equal(r.end,8);assert.equal(range.start,4.25);
  assert.deepEqual(r.corrections[0],{field:'start',from:4.25,to:3.5,reason:'clip-preroll-media-1',policy:{version:'clip-preroll-media-1',mediaSeconds:1.5}});
});
test('preroll cannot invent missing source frames or infer a clipped/unknown start',async()=>{
  const {withPreroll}=await load();assert.equal(withPreroll({...range,start:.2,before:.8}).start,0);
  for(const r of [{...range,startReason:'clipped'},{...range,before:null},{...range,before:3},{...range,start:3}])assert.equal(withPreroll(r).start,r.start);
});
test('overlap and >20 second extensions go to existing manual-review gate',async()=>{
  const {withPreroll}=await load(),{automaticImportPlan}=await import('../renderer/auto-import.mjs');
  assert.equal(automaticImportPlan([withPreroll(range),withPreroll({...range,start:8.1,before:8.85,end:12})],20).save,false);
  assert.equal(automaticImportPlan([withPreroll({...range,end:24})],30).save,false);
});
test('boundary report distinguishes missing evidence and leaves real freeze rates unknown',async()=>{
  const {comparePreroll}=await load(),r=comparePreroll([{source:'auto',detected_start:4.25,detected_end:8,before_at:5,start_reason:'address'},{source:'manual'}]);
  assert.equal(r.samples,1);assert.equal(r.missing,1);assert.equal(r.beforeShortCount,1);assert.equal(r.proposedShortCount,0);assert.equal(r.freezeUnmeasurableRateAfter,null);assert.equal(r.freezeUnmeasurableRateBefore,null);
});
