const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../store.cjs');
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
