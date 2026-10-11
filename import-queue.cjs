const path=require('node:path');
class ImportQueue{
  constructor(importer,owner){this.importer=importer;this.owner=owner;this.current=null;this.advancing=false;}
  async start(files,metadata){
    if(this.current||this.importer.pending||this.importer.processing)throw Error('请先完成当前导入。');
    if(!Array.isArray(files)||files.length<1||files.length>20)throw Error('一次请选择 1–20 个视频。');
    this.current={files:[...files],metadata,owner:this.owner().id,index:0};return this.next();
  }
  async next(){
    const q=this.current;if(!q)return null;
    if(q.owner!==this.owner().id)throw Error('导入用户已切换。');
    if(this.advancing||this.importer.pending||this.importer.processing)throw Error('请先完成或跳过当前视频。');
    if(q.index>=q.files.length){this.current=null;return null;}
    const file=q.files[q.index++],queue={index:q.index,total:q.files.length};this.advancing=true;
    try{return {...await this.importer.begin(file,q.metadata),queue};}
    catch(e){return {name:path.basename(file),error:e.message,queue};}
    finally{this.advancing=false;}
  }
  async stop(){this.current=null;this.importer.close();await this.importer.whenIdle();}
}
module.exports={ImportQueue};
