const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');
class PendingImports{
  constructor(store){this.store=store;store.db.exec('CREATE TABLE IF NOT EXISTS pending_imports(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,name TEXT NOT NULL,ext TEXT NOT NULL,reason TEXT NOT NULL,metadata TEXT NOT NULL,created TEXT NOT NULL)');}
  list(){return this.store.db.prepare('SELECT id,name,reason,created FROM pending_imports WHERE user_id=? ORDER BY created,id').all(this.store.needUser().id);}
  get(id){const r=this.store.db.prepare('SELECT * FROM pending_imports WHERE id=? AND user_id=?').get(String(id),this.store.needUser().id);if(!r)throw Error('找不到这个用户的待处理视频。');return {...r,file:path.join(this.store.root,'pending-imports',r.user_id,r.id+r.ext),metadata:JSON.parse(r.metadata)};}
  async keep(file,metadata,reason){
    const owner=this.store.needUser().id,id=randomUUID(),ext=path.extname(file).toLowerCase();
    if(!['.mp4','.mov','.m4v','.webm'].includes(ext))throw Error('无法保留这种视频格式。');
    const dir=path.join(this.store.root,'pending-imports',owner),dest=path.join(dir,id+ext);await fs.mkdir(dir,{recursive:true});
    try{await fs.copyFile(file,dest);if(this.store.needUser().id!==owner)throw Error('用户已切换。');this.store.db.prepare('INSERT INTO pending_imports VALUES(?,?,?,?,?,?,?)').run(id,owner,path.basename(file),ext,String(reason).slice(0,400),JSON.stringify(metadata),new Date().toISOString());}
    catch(e){await fs.rm(dest,{force:true}).catch(()=>{});throw e;}return id;
  }
  async remove(id){const r=this.get(id);await fs.rm(r.file,{force:true});this.store.db.prepare('DELETE FROM pending_imports WHERE id=? AND user_id=?').run(id,r.user_id);}
}
module.exports={PendingImports};
