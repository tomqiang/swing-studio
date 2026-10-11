const {test}=require('node:test');
const assert=require('node:assert/strict');
const load=()=>import('../renderer/camera.mjs');
test('driver rejection falls back without enabling audio or silently changing device',async()=>{
  const {openCamera}=await load(),calls=[],stream={getTracks:()=>[]};
  const devices={getUserMedia:async c=>{calls.push(c);if(calls.length<3)throw new DOMException('Driver cannot use format','NotReadableError');return stream;}};
  assert.equal(await openCamera(devices,{deviceId:'chosen'}),stream);
  assert.equal(calls.length,3);for(const c of calls){assert.equal(c.audio,false);assert.equal(c.video.deviceId.exact,'chosen');}
  assert.equal(calls[2].video.width,undefined);
});
test('denied permissions are not repeatedly requested',async()=>{
  const {openCamera}=await load();let calls=0;
  await assert.rejects(openCamera({getUserMedia:async()=>{calls++;throw new DOMException('Denied','NotAllowedError');}}),{name:'NotAllowedError'});
  assert.equal(calls,1);
});
test('late camera success after cancellation releases the hardware',async()=>{
  const {openCamera}=await load(),controller=new AbortController();let resolve,stops=0;
  const pending=openCamera({getUserMedia:()=>new Promise(r=>resolve=r)},{signal:controller.signal});
  await Promise.resolve();controller.abort();await assert.rejects(pending,{name:'AbortError'});
  resolve({getTracks:()=>[{stop:()=>stops++}]});await new Promise(r=>setImmediate(r));assert.equal(stops,1);
});
test('hanging drivers time out and late streams are stopped',async()=>{
  const {openCamera}=await load();let resolve,stops=0;
  const pending=openCamera({getUserMedia:()=>new Promise(r=>resolve=r)},{timeoutMs:15});
  await assert.rejects(pending,{name:'TimeoutError'});resolve({getTracks:()=>[{stop:()=>stops++}]});await new Promise(r=>setImmediate(r));assert.equal(stops,1);
});
test('OBS source failure and actual Windows permission denial have distinct guidance',async()=>{
  const {describeCameraError}=await load();assert.match(describeCameraError({name:'NotReadableError'},'OBS Virtual Camera'),/OBS.*启动虚拟摄像机/);
  assert.match(describeCameraError({name:'NotAllowedError'},'OBS Virtual Camera'),/Windows 设置/);
  assert.match(describeCameraError({name:'NotFoundError'}),/没有找到/);
});
