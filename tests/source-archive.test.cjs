const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const {Store}=require('../store.cjs'),{Importer}=require('../importer.cjs');
const {stageSource}=require('../source-archive.cjs');
async function fixture(){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'swing-source-'));const store=new Store(dir);return {dir,store,close:async()=>{store.close();await fs.rm(dir,{recursive:true,force:true});}};}
test('retention defaults off, persists per user, and does not invent old source associations',async()=>{
  const f=await fixture();try{const a=f.store.needUser().id,b=f.store.profiles()[1].id;
    const id=f.store.save(Buffer.from('clip'),'.mp4',{angle:'face'});assert.equal(f.store.get(id).source_id,null);assert.equal(f.store.sourceForVideo(id),null);
    assert.equal(f.store.retainOriginal(),false);f.store.setRetainOriginal(true);assert.throws(()=>f.store.setRetainOriginal('true'));
    f.store.selectProfile(b);assert.equal(f.store.retainOriginal(),false);f.store.selectProfile(a);assert.equal(f.store.retainOriginal(),true);
    f.store.close();f.store=new Store(f.dir);assert.equal(f.store.retainOriginal(),true);assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM sources').get().n,0);
  }finally{f.store.close();await fs.rm(f.dir,{recursive:true,force:true});}
});
test('multi-clip original is byte-identical, shared, reopenable after input cleanup and retained after clip deletion',async()=>{
  const f=await fixture(),importer=new Importer(f.store);try{
    const input=path.join(f.dir,'camera-original.mp4');execFileSync(path.resolve(__dirname,'../vendor/ffmpeg.exe'),['-hide_banner','-loglevel','error','-f','lavfi','-i','color=green:s=160x120:r=30:d=4','-c:v','libx264',input],{windowsHide:true});
    const original=await fs.readFile(input);f.store.setRetainOriginal(true);const source=await importer.begin(input,{angle:'dtl'});
    const ids=await importer.commitBatch(source.token,[{start:0,end:1},{start:2,end:3}]);const archived=f.store.sourceForVideo(ids[0]);
    assert.equal(f.store.sourceForVideo(ids[1]).id,archived.id);assert.equal(archived.sha256,createHash('sha256').update(original).digest('hex'));
    const retained=f.store.sourceFile(archived.id);assert.deepEqual(await fs.readFile(retained),original);await fs.unlink(input);
    const again=await importer.begin(retained,{angle:'dtl'});assert.equal(again.duration,4);const resaved=await importer.commit(again.token,0,1);
    assert.equal(f.store.sourceForVideo(resaved).id,archived.id);assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM sources').get().n,1);
    assert.equal(f.store.sourceReports(archived.id).length,3);
    const owner=f.store.needUser().id;f.store.selectProfile(f.store.profiles()[1].id);assert.throws(()=>f.store.source(archived.id));assert.throws(()=>f.store.sourceForVideo(ids[0]));f.store.selectProfile(owner);
    for(const id of [...ids,resaved])f.store.delete(id);assert.deepEqual(await fs.readFile(retained),original);
  }finally{await f.close();}
});
test('off and cancelled imports create no source archive; rollback removes a staged original',async()=>{
  const f=await fixture(),importer=new Importer(f.store);try{
    const input=path.join(f.dir,'original.mp4');execFileSync(path.resolve(__dirname,'../vendor/ffmpeg.exe'),['-hide_banner','-loglevel','error','-f','lavfi','-i','color=red:s=160x120:r=30:d=2','-c:v','libx264',input],{windowsHide:true});
    const first=await importer.begin(input,{angle:'face'});const id=await importer.commit(first.token,0,1);assert.equal(f.store.sourceForVideo(id),null);
    f.store.setRetainOriginal(true);const cancel=await importer.begin(input,{angle:'face'});importer.cancel(cancel.token);assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM sources').get().n,0);
    const save=f.store.save.bind(f.store);f.store.save=()=>{throw Error('simulated write failure');};
    const failed=await importer.begin(input,{angle:'face'});await assert.rejects(importer.commit(failed.token,0,1),/simulated/);f.store.save=save;
    assert.equal(f.store.db.prepare('SELECT COUNT(*) n FROM sources').get().n,0);assert.deepEqual(await fs.readdir(f.store.sourcesFolder()),[]);assert.equal(f.store.list().length,1);
  }finally{await f.close();}
});
test('archive dedup refuses corruption, and aborted copies leave no partial archive',async()=>{
  const f=await fixture();try{
    const input=path.join(f.dir,'original.mp4');await fs.writeFile(input,'original bytes');
    const staged=await stageSource(f.store,input,'original.mp4');f.store.saveProcessedBatch([],{},'original.mp4',staged.record);
    await fs.writeFile(staged.newFile,'corrupt');await assert.rejects(stageSource(f.store,input,'original.mp4'),/校验失败/);
    assert.equal((await fs.readdir(f.store.sourcesFolder())).length,1);
    const controller=new AbortController();controller.abort();await assert.rejects(stageSource(f.store,input,'original.mp4',controller.signal));assert.equal((await fs.readdir(f.store.sourcesFolder())).length,1);
  }finally{await f.close();}
});
