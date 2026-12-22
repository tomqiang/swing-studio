const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const {Store}=require('../store.cjs'),{Importer,probeInfo}=require('../importer.cjs'),{PendingImports}=require('../pending-imports.cjs');
const ffmpeg=path.resolve(__dirname,'../vendor/ffmpeg.exe'),previews=async dir=>(await fs.readdir(dir)).filter(n=>n.startsWith('.import-preview-'));
test('a preview copy is H.264 with the same timing, clips still come from the original, and copies are cleaned up',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'swing-preview-')),store=new Store(dir),importer=new Importer(store);
  try{
    const source=path.join(dir,'IMG_0066.mov');
    // MPEG-4 Part 2 stands in for any format the player cannot show; it is
    // encodable by every ffmpeg build, unlike HEVC.
    execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc=s=1920x1080:r=30:d=4','-c:v','mpeg4','-q:v','5',source],{windowsHide:true});
    const original=await fs.readFile(source),info=await importer.begin(source,{angle:'face',title:'HEVC'});
    assert.equal(importer.previewSource(info.token),source);
    await importer.preparePreview(info.token);
    const preview=importer.previewSource(info.token);assert.notEqual(preview,source);assert.equal((await previews(dir)).length,1);
    const listing=(()=>{try{execFileSync(ffmpeg,['-hide_banner','-i',preview],{windowsHide:true,stdio:'pipe'});}catch(e){return String(e.stderr);}})();
    assert.match(listing,/Video: h264.*1280x720/);assert.ok(Math.abs((await probeInfo(preview)).duration-4)<.1);
    assert.equal(await importer.preparePreview(info.token),true);assert.equal((await previews(dir)).length,1);
    const id=await importer.commit(info.token,1,3);await importer.whenIdle();
    const clip=(()=>{try{execFileSync(ffmpeg,['-hide_banner','-i',store.file(id)],{windowsHide:true,stdio:'pipe'});}catch(e){return String(e.stderr);}})();
    assert.match(clip,/1920x1080/);assert.deepEqual(await previews(dir),[]);assert.deepEqual(await fs.readFile(source),original);
    const again=await importer.begin(source,{angle:'face'}),job=importer.preparePreview(again.token);importer.cancel(again.token);
    await assert.rejects(job,/取消|失效/);await importer.whenIdle();assert.deepEqual(await previews(dir),[]);
    const kept=await importer.begin(source,{angle:'face'});await importer.preparePreview(kept.token);importer.cancel(kept.token);await importer.whenIdle();assert.deepEqual(await previews(dir),[]);
    await fs.mkdir(path.join(dir,'.import-preview-left'));await importer.removeStalePreviews();assert.deepEqual(await previews(dir),[]);
  }finally{importer.close();await importer.whenIdle();store.close();await fs.rm(dir,{recursive:true,force:true});}
});
test('a partly saved source remembers what was saved and keeps its other settings',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'swing-partial-')),store=new Store(dir),pending=new PendingImports(store);
  try{
    const file=path.join(dir,'topgolf.mov');await fs.writeFile(file,'original');
    const id=await pending.keep(file,{angle:'dtl',club:'8号铁'},'已自动保存 1 杆');pending.markSaved(id,[{start:1,end:5,view:{angle:'side'}}]);
    assert.deepEqual(pending.get(id).metadata,{angle:'dtl',club:'8号铁',autoSaved:[{start:1,end:5}]});
    pending.setReason(id,'自动剪辑失败');assert.equal(pending.list()[0].reason,'自动剪辑失败');
    store.selectProfile(store.profiles().find(p=>p.id!==store.needUser().id).id);assert.throws(()=>pending.markSaved(id,[]));
  }finally{store.close();await fs.rm(dir,{recursive:true,force:true});}
});
