const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../store.cjs');
const { PendingImports } = require('../pending-imports.cjs');
test('source frame rate from the probe persists on the video row and survives restart', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-fps-'));
  let store=new Store(dir);
  try {
    const withFps=store.save(Buffer.from('fps-video'),'.mp4',{angle:'face',club:'7号铁',setup:'家中',source_fps:59.94});
    const without=store.save(Buffer.from('plain-video'),'.mp4',{angle:'face',club:'7号铁',setup:'家中'});
    assert.equal(store.get(withFps).source_fps,59.94);
    assert.equal(store.get(without).source_fps,null);
    store.close();store=new Store(dir);
    assert.equal(store.get(withFps).source_fps,59.94);
  } finally {store.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('fixed profiles, ownership, saved files and remembered profile across restarts', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-store-'));
  let store=new Store(dir);
  try {
    const [alice,bob]=store.profiles();
    assert.deepEqual(store.profiles().map(p=>p.name),['布布','一二']);
    assert.equal(store.user.id,alice.id);
    const id=store.save(Buffer.from('fixture-video'),'.webm',{angle:'face',club:'7号铁',setup:'家中'});
    const savedFile=store.file(id);
    store.update(id,{notes:'test note',analysis:{version:'0.1',value:1}});
    assert.equal(store.list().length,1);
    assert.equal(fs.readFileSync(savedFile,'utf8'),'fixture-video');
    store.selectProfile(bob.id);
    assert.deepEqual(store.list(),[]);
    for (const operation of [()=>store.get(id),()=>store.file(id),()=>store.update(id,{notes:'attack'}),()=>store.delete(id)]) assert.throws(operation,/找不到/);
    assert.throws(()=>store.selectProfile('missing-id'),/请选择/);
    assert.equal(store.user.id,bob.id);
    store.close();store=new Store(dir);assert.equal(store.user.id,bob.id);assert.equal(store.list().length,0);store.selectProfile(alice.id);
    assert.equal(store.list()[0].notes,'test note');assert.equal(store.list()[0].analysis.value,1);
    assert.throws(()=>store.save(Buffer.from('x'),'.exe',{angle:'face'}),/支持/);
    assert.throws(()=>store.save(Buffer.from('x'),'.mp4',{angle:'invalid'}),/机位/);
    store.delete(id);assert.equal(store.list().length,0);assert.equal(fs.existsSync(savedFile),false);
  } finally {store.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('upgrade reuses named profiles and preserves other legacy users and files',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-upgrade-'));let store=new Store(dir);
  try{
    const id=store.user.id,video=store.save(Buffer.from('legacy-video'),'.mp4',{angle:'face'}),file=store.file(video);
    store.update(video,{notes:'old note',analysis:{frames:[1]}});
    store.db.prepare("UPDATE users SET salt='legacy-salt',hash='legacy-hash',hand='left' WHERE id=?").run(id);
    store.db.prepare("INSERT INTO users VALUES('legacy-other','旧用户','salt','hash','right')").run();
    store.db.exec("DROP TABLE preferences; DELETE FROM users WHERE name='一二'");
    store.close();store=new Store(dir);
    assert.equal(store.user.id,id);assert.equal(store.user.hand,'left');assert.equal(store.list()[0].notes,'old note');assert.deepEqual(store.list()[0].analysis.frames,[1]);assert.equal(fs.readFileSync(file,'utf8'),'legacy-video');
    assert.deepEqual(store.profiles().map(p=>p.name),['布布','一二']);assert.ok(store.db.prepare("SELECT id FROM users WHERE id='legacy-other'").get());
    assert.throws(()=>store.selectProfile('legacy-other'),/请选择/);
  }finally{store.close();fs.rmSync(dir,{recursive:true,force:true});}
});

const reportFixture=(i,over={})=>({candidateIndex:i,status:'saved',source:'auto',algorithmVersion:'swing-detection-1',model:'pose_landmarker_full',samplingFps:12,aspect:1.78,config:{quality:{minCoverage:.75}},detectedStart:1+i*6,detectedEnd:5+i*6,beforeAt:1.5+i*6,topAt:2.8+i*6,impactProxyAt:3.4+i*6,quality:.93,wrist:15,startReason:'detected',endReason:'settled',finalStart:1+i*6,finalEnd:5+i*6,corrections:[],...over});

test('detection reports persist per clip, keep raw values, link deferred imports and isolate users',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-reports-'));let store=new Store(dir);
  try{
    const [alice,bob]=store.profiles();
    const src=path.join(dir,'src.mp4');fs.writeFileSync(src,'clip-bytes');
    const clips=[0,1].map(i=>({file:src,thumbnail:src,duration:4,start:1+i*6,end:5+i*6,report:reportFixture(i)}));
    const ids=store.saveProcessedBatch(clips,{angle:'side'},'source.mp4');
    const r0=store.detectionReportsForVideo(ids[0]);assert.equal(r0.length,1);
    assert.equal(r0[0].video_id,ids[0]);assert.equal(r0[0].candidate_index,0);
    assert.equal(r0[0].top_at,2.8);assert.equal(r0[0].impact_proxy_at,3.4);assert.equal(r0[0].before_at,1.5);
    assert.equal(r0[0].start_reason,'detected');assert.equal(r0[0].end_reason,'settled');
    assert.equal(r0[0].quality,.93);assert.equal(r0[0].algorithm_version,'swing-detection-1');assert.equal(r0[0].sampling_fps,12);
    assert.deepEqual(r0[0].config,{quality:{minCoverage:.75}});
    const r1=store.detectionReportsForVideo(ids[1]);assert.equal(r1.length,1);assert.equal(r1[0].candidate_index,1);assert.equal(r1[0].video_id,ids[1]);
    // A later correction writes final_* / correction_json only; raw detected_* never moves.
    const [corrId]=store.saveDetectionReports([reportFixture(0,{detectedEnd:5,finalEnd:5.4,corrections:[{field:'end',from:5,to:5.4,reason:'manual_end'}]})],{videoIds:[ids[0]]});
    const corr=store.detectionReportsForVideo(ids[0]).find(r=>r.id===corrId);
    assert.equal(corr.detected_end,5);assert.equal(corr.final_end,5.4);assert.deepEqual(corr.corrections,[{field:'end',from:5,to:5.4,reason:'manual_end'}]);
    // Manual reports carry null automatic-event fields instead of borrowed ones.
    const [manualId]=store.saveDetectionReports([{candidateIndex:0,status:'manual',source:'manual',detectedStart:2,detectedEnd:6,finalStart:2,finalEnd:6}],{videoIds:[ids[0]]});
    const manual=store.detectionReportsForVideo(ids[0]).find(r=>r.id===manualId);
    assert.equal(manual.status,'manual');assert.equal(manual.top_at,null);assert.equal(manual.impact_proxy_at,null);assert.equal(manual.start_reason,null);assert.equal(manual.end_reason,null);assert.equal(manual.algorithm_version,null);assert.equal(manual.quality,null);
    assert.throws(()=>store.saveDetectionReports([{candidateIndex:0,status:'bogus'}]),/状态/);
    assert.throws(()=>store.saveDetectionReports([{candidateIndex:-1}]),/候选序号/);
    assert.throws(()=>store.saveDetectionReports([{candidateIndex:0,quality:2}]),/质量/);
    // Deferred: reports survive with the pending record, video_id stays NULL.
    const pending=new PendingImports(store);
    const pendingId=await pending.keep(src,{angle:'side'},'候选起点不完整',[reportFixture(0,{status:'deferred',startReason:'clipped'})]);
    const deferred=store.detectionReportsForPending(pendingId);assert.equal(deferred.length,1);
    assert.equal(deferred[0].status,'deferred');assert.equal(deferred[0].pending_import_id,pendingId);assert.equal(deferred[0].video_id,null);assert.equal(deferred[0].start_reason,'clipped');
    // Isolation: the other profile can neither read the video's reports nor the pending ones.
    store.selectProfile(bob.id);assert.throws(()=>store.detectionReportsForVideo(ids[0]),/找不到/);assert.deepEqual(store.detectionReportsForPending(pendingId),[]);
    store.selectProfile(alice.id);
    // Restart: everything is still queryable.
    store.close();store=new Store(dir);
    assert.equal(store.detectionReportsForVideo(ids[0]).length,3);
    assert.equal(store.detectionReportsForPending(pendingId).length,1);
  }finally{store.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('a failed clip rolls back its videos and detection reports together',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-reports-rollback-'));const store=new Store(dir);
  try{
    const src=path.join(dir,'src.mp4');fs.writeFileSync(src,'clip-bytes');
    const clips=[{file:src,thumbnail:src,duration:4,start:0,end:4,report:reportFixture(0)},{file:src,thumbnail:path.join(dir,'missing.jpg'),duration:4,start:5,end:9,report:reportFixture(1)}];
    assert.throws(()=>store.saveProcessedBatch(clips,{angle:'side'},'x.mp4'));
    assert.equal(store.list().length,0);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM detection_reports').get().n,0);
    assert.deepEqual(fs.readdirSync(store.processedFolder()),[]);
  }finally{store.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('legacy database without detection_reports migrates and fabricates no history',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-reports-legacy-'));let store=new Store(dir);
  try{
    const id=store.save(Buffer.from('legacy'),'.mp4',{angle:'face'});store.close();
    const {DatabaseSync}=require('node:sqlite');const raw=new DatabaseSync(path.join(dir,'studio.sqlite'));raw.exec('DROP TABLE detection_reports');raw.close();
    store=new Store(dir);
    assert.deepEqual(store.detectionReportsForVideo(id),[]);
    assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='detection_reports'").get().n,1);
  }finally{store.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('shot outcomes save, persist, validate, isolate by user and die with their video',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-outcomes-'));let store=new Store(dir);
  try{
    const [alice,bob]=store.profiles();
    const id=store.save(Buffer.from('swing'),'.mp4',{angle:'face',club:'7号铁'});
    const other=store.save(Buffer.from('swing-2'),'.mp4',{angle:'face',club:'7号铁'});
    assert.equal(store.getOutcome(id),null);
    const saved=store.saveOutcome(id,{direction:'left',contact:'thin',carry_yards:110,carry_source:'visual_estimate'});
    assert.equal(saved.direction,'left');assert.equal(saved.contact,'thin');assert.equal(saved.carry_yards,110);assert.equal(saved.carry_source,'visual_estimate');
    // Upsert: same video, new values; created_at is kept, other video untouched.
    const updated=store.saveOutcome(id,{direction:'straight',contact:'solid',carry_yards:128,carry_source:'launch_monitor'});
    assert.equal(updated.carry_yards,128);assert.equal(updated.carry_source,'launch_monitor');assert.equal(updated.created_at,saved.created_at);assert.ok(updated.updated_at>=saved.updated_at);
    assert.equal(store.getOutcome(other),null);
    assert.deepEqual(store.listOutcomes().map(o=>o.video_id),[id]);
    // Validation: every bad payload is rejected and leaves the good row intact.
    for(const bad of [
      {direction:'hook',contact:'solid'},
      {direction:'left',contact:' topped '},
      {direction:'left',contact:'top'},
      {direction:'left',contact:'solid',carry_yards:0,carry_source:'launch_monitor'},
      {direction:'left',contact:'solid',carry_yards:-5,carry_source:'launch_monitor'},
      {direction:'left',contact:'solid',carry_yards:601,carry_source:'launch_monitor'},
      {direction:'left',contact:'solid',carry_yards:110},
      {direction:'left',contact:'solid',carry_yards:110,carry_source:'guess'},
      'not-an-object',
    ]) assert.throws(()=>store.saveOutcome(id,bad));
    assert.equal(store.getOutcome(id).carry_yards,128);
    // Carry without a number keeps no source behind.
    const noCarry=store.saveOutcome(other,{direction:'right',contact:'fat'});
    assert.equal(noCarry.carry_yards,null);assert.equal(noCarry.carry_source,null);
    // Isolation: the other profile can neither read, write, clear nor list it.
    store.selectProfile(bob.id);
    assert.throws(()=>store.getOutcome(id),/找不到/);assert.throws(()=>store.saveOutcome(id,{direction:'left'}),/找不到/);assert.throws(()=>store.deleteOutcome(id),/找不到/);assert.deepEqual(store.listOutcomes(),[]);
    store.selectProfile(alice.id);
    // Restart: outcome is read back exactly, not shared with the other video.
    store.close();store=new Store(dir);
    const back=store.getOutcome(id);assert.equal(back.direction,'straight');assert.equal(back.carry_source,'launch_monitor');
    assert.equal(store.getOutcome(other).direction,'right');
    // Clearing an outcome keeps the video and its analysis.
    store.update(other,{analysis:{version:'0.1.0',frames:[]}});
    store.deleteOutcome(other);assert.equal(store.getOutcome(other),null);assert.equal(store.get(other).id,other);assert.deepEqual(store.get(other).analysis?JSON.parse(store.get(other).analysis):null,{version:'0.1.0',frames:[]});
    // Deleting the video removes its outcome too.
    store.delete(id);assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM shot_outcomes WHERE video_id=?').get(id).n,0);assert.throws(()=>store.getOutcome(id),/找不到/);
  }finally{store.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('legacy database without shot_outcomes migrates and invents no outcomes',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-outcomes-legacy-'));let store=new Store(dir);
  try{
    const id=store.save(Buffer.from('legacy'),'.mp4',{angle:'face'});store.close();
    const {DatabaseSync}=require('node:sqlite');const raw=new DatabaseSync(path.join(dir,'studio.sqlite'));raw.exec('DROP TABLE shot_outcomes');raw.close();
    store=new Store(dir);
    assert.equal(store.getOutcome(id),null);assert.deepEqual(store.listOutcomes(),[]);
    store.saveOutcome(id,{direction:'straight',contact:'solid',carry_yards:120,carry_source:'measured_course'});
    assert.equal(store.getOutcome(id).carry_yards,120);
  }finally{store.close();fs.rmSync(dir,{recursive:true,force:true});}
});
