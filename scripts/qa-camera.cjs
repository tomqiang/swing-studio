const path=require('node:path'),fs=require('node:fs/promises');
const {_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..');
async function run(){
  const testDir=await fs.mkdtemp(path.join(root,'.test-data-'));
  const env={...process.env,SWING_STUDIO_DATA:testDir,SWING_CAMERA_DIAGNOSTICS:'1'};delete env.ELECTRON_RUN_AS_NODE;
  // Intentionally do not bypass permission handlers with use-fake-ui-for-media-stream.
  const args=process.env.SWING_TEST_EXE?[]:['.'];
  if(process.env.REAL_CAMERA!=='1')args.push('--use-fake-device-for-media-stream');
  const app=await electron.launch({executablePath:process.env.SWING_TEST_EXE||require('electron'),args,cwd:root,env});
  app.process().stdout.on('data',d=>process.stdout.write(d));app.process().stderr.on('data',d=>process.stderr.write(d));
  try {
    const page=await app.firstWindow();await page.waitForSelector('#app:not([hidden])');
    console.log('DEVICES',await page.evaluate(async()=> (await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput').map(d=>({label:d.label,kind:d.kind}))));
    await page.waitForFunction(()=>document.querySelector('#camera-select').options.length>1);
    console.log('PREVIEW_NOT_STARTED_DEVICE_LIST',await page.locator('#camera-select').textContent());
    await page.click('#enable-camera');
    await page.waitForFunction(()=>!document.querySelector('#enable-camera').disabled,null,{timeout:45000});
    const result=await page.evaluate(()=>({status:document.querySelector('#camera-status').textContent,error:document.querySelector('#camera-notice').textContent,ready:!document.querySelector('#record').disabled,videoWidth:document.querySelector('#camera').videoWidth}));
    console.log('CAMERA_RESULT',JSON.stringify(result));
    if(process.env.EXPECT_OBS_UNAVAILABLE==='1'){
      if(result.ready||!result.error.includes('OBS')||!result.error.includes('启动虚拟摄像机'))throw Error('Expected actionable OBS startup failure');
      if(await page.locator('#camera-select').isDisabled())throw Error('Device picker must remain usable after failure');
      console.log('PASS: real OBS unavailable state has persistent guidance and usable device picker; real preview unavailable');return;
    }
    if(!result.ready)throw Error(result.error||'Camera did not start');
    await page.click('[data-page="library"]');
    if(await page.evaluate(()=>document.querySelector('#camera').srcObject!==null))throw Error('Camera stream not released');
    console.log('PASS: camera preview and track release, without permission bypass; no footage saved');
  }finally {await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
