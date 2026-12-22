const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');
class PendingImports{
  constructor(store){this.store=store;store.db.exec('CREATE TABLE IF NOT EXISTS pending_imports(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,name TEXT NOT NULL,ext TEXT NOT NULL,reason TEXT NOT NULL,metadata TEXT NOT NULL,created TEXT NOT NULL)');}
  list(){return this.store.db.prepare('SELECT id,name,reason,created FROM pending_imports WHERE user_id=? ORDER BY created,id').all(this.store.needUser().id);}
  get(id){const r=this.store.db.prepare('SELECT * FROM pending_imports WHERE id=? AND user_id=?').get(String(id),this.store.needUser().id);if(!r)throw Error('找不到这个用户的待处理视频。');return {...r,file:path.join(this.store.root,'pending-imports',r.user_id,r.id+r.ext),metadata:JSON.parse(r.metadata)};}
  async keep(file,metadata,reason,reports){
    const owner=this.store.needUser().id,id=randomUUID(),ext=path.extname(file).toLowerCase();
    if(!['.mp4','.mov','.m4v','.webm'].includes(ext))throw Error('无法保留这种视频格式。');
    const dir=path.join(this.store.root,'pending-imports',owner),dest=path.join(dir,id+ext);await fs.mkdir(dir,{recursive:true});
    try{
      await fs.copyFile(file,dest);if(this.store.needUser().id!==owner)throw Error('用户已切换。');
      // The pending row and its detection reports commit together: a source
      // deferred after a scan must never lose the candidates that caused it.
      this.store.db.exec('BEGIN IMMEDIATE');
      try{
        this.store.db.prepare('INSERT INTO pending_imports VALUES(?,?,?,?,?,?,?)').run(id,owner,path.basename(file),ext,String(reason).slice(0,400),JSON.stringify(metadata),new Date().toISOString());
        if(Array.isArray(reports))for(const report of reports)this.store.insertDetectionReport({...report,status:report.status==='discarded'?'discarded':'deferred'},{pendingImportId:id,sourceName:path.basename(file)});
        this.store.db.exec('COMMIT');
      }catch(e){this.store.db.exec('ROLLBACK');throw e;}
    }
    catch(e){await fs.rm(dest,{force:true}).catch(()=>{});throw e;}return id;
  }
  // Bounds already saved from this source, so a later review does not offer
  // the same swings again as new ones.
  markSaved(id,ranges){
    const r=this.get(id),autoSaved=ranges.map(({start,end})=>({start,end}));
    this.store.db.prepare('UPDATE pending_imports SET metadata=? WHERE id=? AND user_id=?').run(JSON.stringify({...r.metadata,autoSaved}),id,r.user_id);
  }
  setReason(id,reason){const r=this.get(id);this.store.db.prepare('UPDATE pending_imports SET reason=? WHERE id=? AND user_id=?').run(String(reason).slice(0,400),id,r.user_id);}
  async remove(id){const r=this.get(id);await fs.rm(r.file,{force:true});this.store.db.prepare('DELETE FROM pending_imports WHERE id=? AND user_id=?').run(id,r.user_id);}
}
module.exports={PendingImports};
