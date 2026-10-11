const {test}=require('node:test'),assert=require('node:assert/strict');
function sample(){
  const frames=Array.from({length:61},(_,i)=>({t:i/30,p:Array.from({length:33},(_,j)=>({x:j===0?.5+i*.001:.5,y:[11,12].includes(j)?.3:[23,24].includes(j)?.6:.2,visibility:1}))}));
  return {id:'current',user_id:'a',angle:'face',club:'7',setup:'home',created:'2026-10-10',captured_at:'2026-10-10',analysis:{version:'0.1.0',aspect:1,frames,markers:{address:0,top:1,impact:2,confirmed:false},metrics:{tempo:null,headTravel:null,torsoChange:null}}};
}
test('preview explains measurements and evidence without changing saved confirmation or history',async()=>{
  const {swingInsights}=await import('../renderer/insights.mjs');const v=sample(),saved=JSON.stringify(v);
  const report=swingInsights(v);assert.equal(report.state,'preview');assert.equal(report.cards.length,3);assert.equal(report.metrics.tempo,1);
  assert.match(report.cards[1].observation,/20.0%.*2.00 秒.*右/);assert.equal(report.cards[1].moments.at(-1).time,2);
  assert.ok(report.cards.every(c=>c.advice&&c.moments.length>=2));assert.equal(JSON.stringify(v),saved);
});
test('no invented analysis when poses or stages are insufficient',async()=>{
  const {swingInsights}=await import('../renderer/insights.mjs');const v=sample();v.analysis.markers.top=null;assert.equal(swingInsights(v).state,'incomplete');
  v.analysis.markers.top=1;for(let i=15;i<40;i++)v.analysis.frames[i].p=[];
  const report=swingInsights(v);assert.equal(report.state,'limited');assert.equal(report.cards.length,0);assert.equal(swingInsights({}).state,'empty');
});
test('freeze card appears only with a measured real-time freeze and never judges its length',async()=>{
  const {swingInsights}=await import('../renderer/insights.mjs');
  const frames=[];const address=3.8,top=4.3,impact=4.6;
  for(let i=0;i<=150;i++){const t=i/30;const off=t<.5?(t-.5)*.6:0;const wy=t<=address?.55:t<=top?.55-(t-address)/(top-address)*.35:.2+(t-top)/(impact-top)*.35;
    frames.push({t,p:Array.from({length:33},(_,j)=>({x:.5+off,y:j===0?.25:[11,12].includes(j)?.3:[23,24].includes(j)?.6:[15,16].includes(j)?wy:.4,visibility:1}))});}
  const v={id:'cur',user_id:'a',angle:'face',club:'7',setup:'home',created:'2026-10-10',captured_at:'2026-10-10',
    analysis:{version:'0.1.0',aspect:1,frames,markers:{address,top,impact,confirmed:true,settledAt:.5,settledSource:'manual'},
    captureTiming:{sourceFps:30,slowMotionFactor:1,basis:'user_confirmed',timingQuality:'real_time'},metrics:{tempo:null,headTravel:null,torsoChange:null,freezeDuration:3.3}}};
  const report=swingInsights(v,[]);
  const freeze=report.cards.find(c=>c.id==='freeze');
  assert.ok(freeze,'freeze card missing');
  assert.match(freeze.observation,/3\.3 秒/);
  assert.match(freeze.meaning,/不代表好坏|不判断长短/);
  // Without a time baseline the same swing must not gain a freeze card.
  const noBase=structuredClone(v);noBase.analysis.captureTiming={sourceFps:30,slowMotionFactor:null,basis:'unknown',timingQuality:'media_time_only'};noBase.analysis.frames=frames;
  assert.equal(swingInsights(noBase,[]).cards.some(c=>c.id==='freeze'),false);
});
test('baseline only uses earlier confirmed personal recordings with matching conditions',async()=>{
  const {swingInsights}=await import('../renderer/insights.mjs');const v=sample();v.analysis.markers.confirmed=true;
  const historical=Array.from({length:3},(_,i)=>({...sample(),id:'old'+i,created:'2026-10-0'+(i+1),captured_at:'2026-10-0'+(i+1),analysis:{...v.analysis,metrics:{tempo:2,headTravel:10,torsoChange:2}}}));
  const report=swingInsights(v,historical);assert.match(report.cards[0].meaning,/中位数 2.00.*减少 1.00/);
  for(const override of [{is_reference:1},{user_id:'b'},{angle:'dtl'},{club:'9'},{setup:'other'},{created:'2026-10-11',captured_at:'2026-10-11'},{analysis:{...historical[2].analysis,version:'new'}},{analysis:{...historical[2].analysis,markers:{confirmed:false}}}]){
    const r=swingInsights(v,[...historical.slice(0,2),{...historical[2],...override}]);assert.doesNotMatch(r.cards[0].meaning,/中位数/);
  }
  v.analysis.markers.confirmed=false;assert.doesNotMatch(swingInsights(v,historical).cards[0].meaning,/中位数/);
});
