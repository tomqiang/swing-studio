const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {PhoneTransfer}=require('../phone-transfer.cjs');
const options={host:'127.0.0.1',networks:()=>[{name:'Test',address:'127.0.0.1'}]},owner={id:'bubu',name:'布布'};
async function waitFor(fn){const deadline=Date.now()+3000;while(!fn()){if(Date.now()>deadline)throw Error('Timed out');await new Promise(r=>setTimeout(r,10));}}

test('multiple uploads preserve duplicate filenames, completed files survive retries, and the batch is claimed only when complete',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'swing-phone-batch-')),phone=new PhoneTransfer(root,{...options,maxBytes:100,maxBatchBytes:150});
  try{
    const info=await phone.start(owner,{}),url=new URL(info.urls[0].url),base=url.origin,headers={Authorization:'Bearer '+url.hash.slice(1)};
    const manifest=files=>fetch(base+'/batch',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({files})});
    assert.equal((await manifest(Array(21).fill({name:'x.mp4',size:1}))).status,400);
    assert.equal((await manifest([{name:'x.mp4',size:100},{name:'y.mp4',size:100}])).status,400);
    assert.equal((await manifest([{name:'../x.mp4',size:5}])).status,400);
    const files=[{name:'同名.mp4',size:5},{name:'同名.mp4',size:6}];assert.equal((await manifest(files)).status,200);
    const post=(i,name,size,body)=>fetch(base+'/upload',{method:'POST',headers:{...headers,'X-File-Index':String(i),'X-File-Name':encodeURIComponent(name),'X-File-Size':String(size)},body});
    assert.equal((await post(3,'同名.mp4',5,'first')).status,400);
    assert.equal((await post(0,'同名.mp4',5,'first')).status,200);assert.equal(phone.status().phase,'waiting');assert.equal(phone.status().completed,1);assert.throws(()=>phone.take(owner),/完整/);
    assert.deepEqual((await (await manifest(files)).json()).completed,[0]);assert.equal((await manifest([{name:'different.mp4',size:5}])).status,400);
    const req=http.request(base+'/upload',{method:'POST',headers:{...headers,'X-File-Index':'1','X-File-Name':encodeURIComponent('同名.mp4'),'X-File-Size':'6','Content-Length':'6'}});req.on('error',()=>{});req.write('xx');await waitFor(()=>phone.status().received===2);req.destroy();await waitFor(()=>phone.status().phase==='waiting'&&!phone.current.upload);
    assert.equal(phone.status().completed,1);assert.equal(await fs.readFile(phone.current.items[0].file,'utf8'),'first');
    assert.equal((await post(0,'同名.mp4',5,'first')).status,200);assert.equal(phone.status().completed,1);
    assert.equal((await post(1,'同名.mp4',6,'second')).status,200);assert.equal(phone.status().phase,'uploaded');assert.equal(phone.status().batchReceived,11);
    const selected=phone.take(owner);assert.equal(selected.files.length,2);assert.notEqual(selected.files[0],selected.files[1]);assert.deepEqual(await Promise.all(selected.files.map(file=>fs.readFile(file,'utf8'))),['first','second']);
    await phone.stop();assert.deepEqual(await fs.readdir(root),[]);
  }finally{await phone.stop();await fs.rm(root,{recursive:true,force:true});}
});
test('phone upload requires current QR token, validates origin/name/size, isolates owner and cleans up',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'swing-phone-')),phone=new PhoneTransfer(root,{...options,maxBytes:1024});
  try{
    const info=await phone.start(owner,{angle:'face'}),url=new URL(info.urls[0].url),base=url.origin,headers={Authorization:'Bearer '+url.hash.slice(1)};
    assert.equal((await fetch(base+'/session')).status,401);assert.equal((await fetch(base+'/session',{headers:{Authorization:'Bearer wrong'}})).status,401);
    assert.equal((await fetch(base+'/session',{headers:{...headers,Origin:'https://example.com'}})).status,403);
    assert.equal(await new Promise((resolve,reject)=>{http.get(base+'/session',{headers:{...headers,Host:'attacker.example'}},res=>{res.resume();resolve(res.statusCode);}).on('error',reject);}),403);
    assert.equal((await (await fetch(base+'/session',{headers})).json()).owner,'布布');
    assert.equal((await fetch(base+'/../studio.sqlite',{headers})).status,404);
    const post=(name,size,body=Buffer.from('video'))=>fetch(base+'/upload',{method:'POST',headers:{...headers,'X-File-Name':encodeURIComponent(name),'X-File-Size':String(size)},body});
    assert.equal((await post('../escape.mp4',5)).status,400);assert.equal((await post('virus.exe',5)).status,400);assert.equal((await post('large.mp4',1025)).status,413);assert.equal((await post('mismatch.mp4',6)).status,400);
    assert.equal((await post('挥杆.mp4',5)).status,200);assert.equal(phone.status().phase,'uploaded');assert.equal(phone.status().received,5);
    assert.equal((await post('again.mp4',5)).status,409);assert.throws(()=>phone.take({id:'yier'}),/用户/);
    const selected=phone.take(owner);assert.equal(await fs.readFile(selected.file,'utf8'),'video');assert.deepEqual(selected.metadata,{angle:'face'});
    await phone.stop();assert.deepEqual(await fs.readdir(root),[]);await assert.rejects(fetch(base+'/session',{headers}));
    const next=await phone.start(owner,{});assert.notEqual(new URL(next.urls[0].url).hash,url.hash);
  }finally{await phone.stop();await fs.rm(root,{recursive:true,force:true});}
});
test('interrupted uploads remove partial files and allow retry; expiration closes receiver',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'swing-phone-abort-')),phone=new PhoneTransfer(root,options);
  try{
    const info=await phone.start(owner,{}),url=new URL(info.urls[0].url),token=url.hash.slice(1);
    const req=http.request(url.origin+'/upload',{method:'POST',headers:{Authorization:'Bearer '+token,'X-File-Name':'partial.mov','X-File-Size':'100','Content-Length':'100'}});req.on('error',()=>{});req.write(Buffer.alloc(10));
    await waitFor(()=>phone.status().received===10);req.destroy();await waitFor(()=>phone.status().phase==='waiting'&&!phone.current.upload);assert.deepEqual(await fs.readdir(phone.current.dir),[]);
    const retry=await fetch(url.origin+'/upload',{method:'POST',headers:{Authorization:'Bearer '+token,'X-File-Name':'partial.mov','X-File-Size':'5'},body:'video'});assert.equal(retry.status,200);
    await phone.stop();const expiring=new PhoneTransfer(root,{...options,ttl:100});const old=await expiring.start(owner,{});await waitFor(()=>expiring.status().phase==='expired');await assert.rejects(fetch(new URL(old.urls[0].url).origin+'/'));await expiring.stop();
    assert.deepEqual(await fs.readdir(root),[]);
  }finally{await phone.stop();await fs.rm(root,{recursive:true,force:true});}
});
