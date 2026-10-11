const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {Store}=require('../store.cjs'),{PendingImports}=require('../pending-imports.cjs');
test('unrecognized originals survive source cleanup and restart, with per-user isolation and explicit completion',async()=>{
  const dir=await fs.mkdtemp(path.join(__dirname,'../.test-data-'));let store=new Store(dir),pending=new PendingImports(store);const owner=store.needUser().id,other=store.profiles().find(p=>p.id!==owner).id;
  const file=path.join(dir,'original.mov');await fs.writeFile(file,'unreadable upload still preserved');
  const id=await pending.keep(file,{angle:'unknown',club:'7号铁'},'无可靠候选');await fs.unlink(file);assert.equal(pending.list().length,1);
  store.selectProfile(other);assert.deepEqual(pending.list(),[]);assert.throws(()=>pending.get(id));await assert.rejects(pending.remove(id));
  store.selectProfile(owner);store.db.close();store=new Store(dir);pending=new PendingImports(store);
  const row=pending.get(id);assert.equal(row.name,'original.mov');assert.equal(row.metadata.club,'7号铁');assert.equal(await fs.readFile(row.file,'utf8'),'unreadable upload still preserved');
  await pending.remove(id);assert.deepEqual(pending.list(),[]);await assert.rejects(fs.stat(row.file));store.db.close();
});
