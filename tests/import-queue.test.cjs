const {test}=require('node:test'),assert=require('node:assert/strict');
const {ImportQueue}=require('../import-queue.cjs');
test('queue preserves order and owner, exposes per-file failures, and blocks premature advancement',async()=>{
  let owner={id:'a'};const importer={pending:null,processing:false,async begin(file,metadata){if(file==='broken.mov')throw Error('无法解码');this.pending={file};return {token:file,name:file,metadata};},close(){this.pending=null;},whenIdle(){return Promise.resolve();}};
  const queue=new ImportQueue(importer,()=>owner),meta={angle:'unknown'};
  const first=await queue.start(['one.mp4','broken.mov','three.mp4'],meta);assert.equal(first.name,'one.mp4');assert.deepEqual(first.queue,{index:1,total:3});
  await assert.rejects(queue.next(),/当前视频/);await assert.rejects(queue.start(['x.mp4'],meta),/当前导入/);
  importer.pending=null;owner={id:'b'};await assert.rejects(queue.next(),/用户/);owner={id:'a'};
  const broken=await queue.next();assert.match(broken.error,/解码/);assert.equal(broken.queue.index,2);
  const third=await queue.next();assert.equal(third.token,'three.mp4');assert.equal(third.metadata,meta);importer.pending=null;assert.equal(await queue.next(),null);assert.equal(queue.current,null);
  await assert.rejects(queue.start(Array(21).fill('x'),meta),/1–20/);
  await queue.start(['one.mp4','two.mp4'],meta);await queue.stop();assert.equal(importer.pending,null);assert.equal(await queue.next(),null);
});
