const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {DatabaseSync}=require('node:sqlite');
const {Store}=require('../store.cjs'),{backupLibrary,listBackups,backupsFolder}=require('../library-backup.cjs');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'swing-backup-'));
const at=d=>new Date(2026,9,d,9,30,0);
test('a daily verified snapshot includes committed WAL rows, and only old copies beyond the limit go',()=>{
  const dir=temp();
  try{
    assert.equal(backupLibrary(dir).state,'none');
    const store=new Store(dir);store.setRetainOriginal(true);
    // The store stays open: this row may still be only in the WAL file.
    const first=backupLibrary(dir,{now:at(1),keep:3});assert.equal(first.state,'created');
    const copy=new DatabaseSync(first.latest.file,{readOnly:true});
    assert.equal(copy.prepare("SELECT value FROM preferences WHERE key LIKE 'retain_original:%'").get().value,'true');copy.close();
    assert.equal(backupLibrary(dir,{now:at(1),keep:3}).state,'current');assert.equal(listBackups(dir).length,1);
    fs.writeFileSync(path.join(backupsFolder(dir),'my-own-copy.sqlite'),'keep me');
    for(const d of [2,3,4,5])assert.equal(backupLibrary(dir,{now:at(d),keep:3}).state,'created');
    assert.deepEqual(listBackups(dir).map(b=>b.name.slice(7,17)),['2026-10-05','2026-10-04','2026-10-03']);
    assert.ok(fs.existsSync(path.join(backupsFolder(dir),'my-own-copy.sqlite')));
    store.close();
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('a damaged library is reported and never replaces or removes good copies',()=>{
  const dir=temp();
  try{
    new Store(dir).close();const good=backupLibrary(dir,{now:at(1),keep:1});assert.equal(good.state,'created');
    const bytes=fs.readFileSync(good.latest.file);
    fs.writeFileSync(path.join(dir,'studio.sqlite'),'this is not a database, '.repeat(400));
    const result=backupLibrary(dir,{now:at(2),keep:1});
    assert.equal(result.state,'damaged');assert.ok(result.error);assert.equal(result.latest.name,good.latest.name);
    assert.deepEqual(fs.readFileSync(good.latest.file),bytes);
    assert.deepEqual(fs.readdirSync(backupsFolder(dir)),[good.latest.name]);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
