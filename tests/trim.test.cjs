const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const {Store}=require('../store.cjs'),{Importer,clipRange,probe}=require('../importer.cjs');
test('clip bounds reject invalid, reversed, overlong and non-finite selections',()=>{
  for(const [start,end] of [[-1,2],[2,1],[0,21],[0,10.2],[NaN,2],[0,.1]])assert.throws(()=>clipRange(start,end,10));
  assert.deepEqual(clipRange(2,5,10),{start:2,end:5});
});
test('frame rate parsing reads the video stream fps and never guesses',()=>{
  const {parseFrameRate}=require('../importer.cjs');
  const info=['Input #0, mov,mp4,m4a,3gp,3g2,mj2, from \'clip.mp4\':','  Duration: 00:00:06.11, start: 0.000000, bitrate: 13000 kb/s','  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1080x1920, 13100 kb/s, 29.97 fps, 29.97 tbr, 600 tbn (default)','  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s (default)'].join('\n');
  assert.equal(parseFrameRate(info),29.97);
  assert.equal(parseFrameRate('  Stream #0:0: Video: hevc, yuv420p, 1920x1080, 240 fps, 240 tbr, 90k tbn'),240);
  assert.equal(parseFrameRate('  Stream #0:0: Audio: aac, 48000 Hz'),null);
  assert.equal(parseFrameRate('no streams at all'),null);
  assert.equal(parseFrameRate(''),null);
});
test('real trimming cuts between keyframes, preserves source, isolates preview and cleans cancellation',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'swing-trim-')),store=new Store(dir),importer=new Importer(store),ffmpeg=path.resolve(__dirname,'../vendor/ffmpeg.exe');
  try{
    const source=path.join(dir,'原始 测试.mp4');
    execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i','color=red:s=160x120:r=30:d=2','-f','lavfi','-i','color=blue:s=160x120:r=30:d=2','-f','lavfi','-i','color=green:s=160x120:r=30:d=2','-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]','-map','[v]','-c:v','libx264','-g','180','-metadata','creation_time=2026-09-02T15:30:00Z',source],{windowsHide:true});
    const original=await fs.readFile(source),sourceInfo=await importer.begin(source,{angle:'face',title:'裁剪测试'});
    assert.equal(store.list().length,0);assert.equal(sourceInfo.duration,6);assert.equal(sourceInfo.capturedAt,'2026-09-02T15:30:00.000Z');assert.equal(importer.need(sourceInfo.token).file,source);
    const first=store.user.id;store.selectProfile(store.profiles()[1].id);assert.throws(()=>importer.need(sourceInfo.token),/失效/);store.selectProfile(first);
    await assert.rejects(importer.commit(sourceInfo.token,4,3),/请选择/);assert.equal(store.list().length,0);
    const id=await importer.commit(sourceInfo.token,1.5,4.5),output=store.file(id);
    assert.ok(Math.abs(await probe(output)-3)<.08);assert.equal(store.get(id).captured_at,'2026-09-02T15:30:00.000Z');assert.equal((await require('../importer.cjs').probeInfo(output)).capturedAt,'2026-09-02T15:30:00.000Z');assert.equal(store.list().length,1);assert.deepEqual(await fs.readFile(source),original);assert.throws(()=>importer.need(sourceInfo.token),/失效/);
    const pixel=t=>execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-ss',String(t),'-i',output,'-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{windowsHide:true});
    const red=pixel(.1),blue=pixel(1.5),green=pixel(2.8);assert.ok(red[0]>200&&red[2]<30);assert.ok(blue[2]>200&&blue[0]<30);assert.ok(green[1]>90&&green[0]<30);
    const next=await importer.begin(source,{angle:'face'}),job=importer.commit(next.token,0,5);importer.cancel(next.token);await assert.rejects(job,/取消/);
    assert.equal(store.list().length,1);assert.deepEqual((await fs.readdir(dir)).filter(n=>n.startsWith('.import-')),[]);assert.deepEqual(await fs.readFile(source),original);
    const batchSource=await importer.begin(source,{angle:'face',title:'批次测试'});
    await assert.rejects(importer.commitBatch(batchSource.token,[{start:0,end:1},{start:0,end:1}]),/重复/);
    const batchIds=await importer.commitBatch(batchSource.token,[{start:4,end:5,view:{angle:'side',source:'auto',reason:'测试'}},{start:0,end:1,view:{angle:'face',source:'manual',reason:'纠正'}}]);assert.equal(batchIds.length,2);
    const rows=batchIds.map(id=>store.get(id));assert.equal(rows[0].source_start,0);assert.equal(rows[0].angle,'face');assert.equal(rows[0].angle_source,'manual');assert.equal(rows[1].angle,'side');assert.equal(rows[1].angle_source,'auto');assert.ok(rows.every(v=>v.captured_at==='2026-09-02T15:30:00.000Z'));assert.equal(rows[1].source_start,4);assert.equal(rows[0].batch_id,rows[1].batch_id);
    for(const id of batchIds){assert.equal(store.get(id).storage,'processed');assert.ok(store.file(id).startsWith(store.processedFolder()+path.sep));assert.ok((await fs.stat(store.thumbnailFile(id))).size>0);}
    const beforeCount=store.list().length,partial=await importer.begin(source,{angle:'face'}),pending=importer.commitBatch(partial.token,[{start:0,end:1},{start:1,end:2},{start:2,end:3}]);
    const outcome=pending.then(()=>null,e=>e);const deadline=Date.now()+10000;
    while(importer.pending?.completed<1&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
    assert.equal(store.list().length,beforeCount);importer.cancel(partial.token);assert.match((await outcome).message,/取消|失效/);assert.equal(store.list().length,beforeCount);
    assert.deepEqual((await fs.readdir(dir)).filter(n=>n.startsWith('.import-')),[]);
    const thumbnail=store.thumbnailFile(batchIds[0]);store.delete(batchIds[0]);await assert.rejects(fs.stat(thumbnail));
    const remaining=store.list().length,processedFiles=await fs.readdir(store.processedFolder());
    assert.throws(()=>store.saveProcessedBatch([{file:source,thumbnail:store.thumbnailFile(batchIds[1]),duration:1,start:0,end:1},{file:source,thumbnail:path.join(dir,'missing.jpg'),duration:1,start:2,end:3}],{angle:'face'},'failure.mp4'));
    assert.equal(store.list().length,remaining);assert.deepEqual(await fs.readdir(store.processedFolder()),processedFiles);
  }finally{importer.close();store.close();await fs.rm(dir,{recursive:true,force:true});}
});
test('importer validates detection report correspondence, enums and ranges',()=>{
  const {validateDetectionReport,manualReport}=require('../importer.cjs');
  const range={start:1,end:5};
  const good={candidateIndex:0,status:'saved',source:'auto',algorithmVersion:'swing-detection-1',model:'pose_landmarker_full',samplingFps:12,aspect:1.78,config:{quality:{minCoverage:.75}},detectedStart:1,detectedEnd:5,beforeAt:1.6,topAt:2.8,impactProxyAt:3.4,quality:.93,wrist:15,startReason:'detected',endReason:'settled',finalStart:1,finalEnd:5,corrections:[]};
  const normalized=validateDetectionReport(good,0,range,20);
  assert.equal(normalized.topAt,2.8);assert.equal(normalized.impactProxyAt,3.4);assert.equal(normalized.candidateIndex,0);assert.deepEqual(normalized.config,{quality:{minCoverage:.75}});
  assert.throws(()=>validateDetectionReport({...good,candidateIndex:1},0,range,20),/顺序/);
  assert.throws(()=>validateDetectionReport({...good,status:'bogus'},0,range,20),/状态/);
  assert.throws(()=>validateDetectionReport({...good,startReason:'bogus'},0,range,20),/起点原因/);
  assert.throws(()=>validateDetectionReport({...good,endReason:'bogus'},0,range,20),/终点原因/);
  assert.throws(()=>validateDetectionReport({...good,quality:1.5},0,range,20),/质量/);
  assert.throws(()=>validateDetectionReport({...good,wrist:14},0,range,20),/手腕/);
  assert.throws(()=>validateDetectionReport({...good,topAt:99},0,range,20),/超出/);
  assert.throws(()=>validateDetectionReport({...good,finalEnd:5.4},0,range,20),/不一致/);
  assert.throws(()=>validateDetectionReport({...good,algorithmVersion:''},0,range,20),/算法版本/);
  assert.throws(()=>validateDetectionReport(null,0,range,20),/缺少/);
  const manual=manualReport(0,range);assert.equal(manual.status,'manual');assert.equal(manual.source,'manual');assert.equal(manual.topAt,null);assert.equal(manual.startReason,null);assert.equal(manual.finalStart,1);assert.equal(manual.finalEnd,5);
});
