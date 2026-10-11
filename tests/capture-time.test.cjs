const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {embeddedCaptureTime}=require('../importer.cjs'),{Store}=require('../store.cjs');
test('embedded capture dates preserve timezone and never fall back to filesystem/upload time',()=>{
  assert.equal(embeddedCaptureTime('creation_time : 2026-09-05T10:30:00.000000Z'),'2026-09-05T10:30:00.000Z');
  assert.equal(embeddedCaptureTime('com.apple.quicktime.creationdate : 2026-09-05T10:30:00-0700'),'2026-09-05T17:30:00.000Z');
  for(const metadata of ['','creation_time : 1904-01-01T00:00:00Z','creation_time : 2026-09-05T10:30:00','creation_time : nonsense','creation_time : 2099-09-05T10:30:00Z'])assert.equal(embeddedCaptureTime(metadata),null);
});
test('capture chronology, missing dates, view corrections, ownership and persistence',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-dates-'));let store=new Store(dir);
  try{
    const original=store.user.id,meta={angle:'side',angle_source:'auto',captured_source:'embedded'};
    const recent=store.save(Buffer.from('clip'),'.mp4',{...meta,captured_at:'2026-09-08T00:00:00Z'});
    const older=store.save(Buffer.from('clip'),'.mp4',{...meta,captured_at:'2026-09-01T00:00:00Z'});
    const unknown=store.save(Buffer.from('clip'),'.mp4',{angle:'unknown',angle_source:'auto'});
    assert.deepEqual(store.list().map(v=>v.id),[recent,older,unknown]);assert.equal(store.get(unknown).captured_at,null);
    store.update(unknown,{captured_at:'2026-09-10T00:00:00Z',angle:'face'});assert.equal(store.list()[0].id,unknown);assert.equal(store.get(unknown).captured_source,'manual');assert.equal(store.get(unknown).angle_source,'manual');
    assert.throws(()=>store.update(unknown,{captured_at:'not a date'}),/拍摄时间/);assert.throws(()=>store.update(unknown,{angle:'invalid'}),/机位/);
    store.selectProfile(store.profiles()[1].id);assert.throws(()=>store.update(unknown,{captured_at:null}),/找不到/);
    store.close();store=new Store(dir);store.selectProfile(original);assert.equal(store.get(recent).captured_source,'embedded');assert.equal(store.get(recent).angle_source,'auto');
  }finally{store.close();fs.rmSync(dir,{recursive:true,force:true});}
});
