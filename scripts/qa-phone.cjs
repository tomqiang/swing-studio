const path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict');
const {_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
async function run(){
  const testDir=await fs.mkdtemp(path.join(root,'.test-data-')),out=path.join(root,'qa-output'),source=path.join(testDir,'golfdb-test.mp4');
  execFileSync(path.join(root,'vendor/ffmpeg.exe'),['-hide_banner','-loglevel','error','-i',path.join(out,'golfdb-test.mp4'),'-c','copy','-metadata','creation_time=2026-09-06T15:30:00Z',source],{windowsHide:true});
  const secondDir=path.join(testDir,'second');await fs.mkdir(secondDir);const second=path.join(secondDir,'golfdb-test.mp4');execFileSync(path.join(root,'vendor/ffmpeg.exe'),['-hide_banner','-loglevel','error','-i',source,'-c','copy','-metadata','creation_time=2026-09-07T15:30:00Z',second],{windowsHide:true});
  const broken=path.join(testDir,'broken.mov');await fs.writeFile(broken,'invalid video retained for review');
  const env={...process.env,SWING_STUDIO_DATA:testDir};delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({executablePath:process.env.SWING_TEST_EXE||require('electron'),args:process.env.SWING_TEST_EXE?[]:['.'],cwd:root,env});const errors=[];
  try{
    const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForSelector('#app:not([hidden])');
    await page.selectOption('#user-select',{label:'一二'});await page.waitForFunction(()=>document.querySelector('#username').textContent==='一二'&&!document.querySelector('#user-select').disabled);
    await page.click('#phone-import');await page.waitForSelector('#phone-dialog[open]');assert.equal(await page.textContent('#phone-owner'),'上传到：一二');assert.equal(await page.locator('#user-select').isDisabled(),true);
    assert.ok((await page.getAttribute('#phone-qr','src')).startsWith('data:image/gif;base64,'));await page.screenshot({path:path.join(out,'11-phone-qr.png'),fullPage:true});
    const url=await page.inputValue('#phone-url');
    const nextWindow=app.waitForEvent('window');await app.evaluate(({BrowserWindow},url)=>{const mobile=new BrowserWindow({width:430,height:920,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});mobile.loadURL(url);},url);
    const mobile=await nextWindow;mobile.on('pageerror',e=>errors.push(e.message));await mobile.setViewportSize({width:390,height:844});await mobile.waitForFunction(()=>!document.querySelector('#video').disabled);assert.equal(await mobile.textContent('#owner'),'一二');
    await mobile.screenshot({path:path.join(out,'12-phone-upload.png'),fullPage:true});
    const protectedProfile=await page.evaluate(async()=>{const other=(await window.studio.profiles()).find(p=>p.name==='布布');try{await window.studio.selectProfile(other.id);return false;}catch{return true;}});assert.equal(protectedProfile,true);
    assert.equal(await mobile.getAttribute('#video','multiple'),'');await mobile.setInputFiles('#video',[source,broken,second]);assert.equal(await mobile.locator('#upload-list li').count(),3);await mobile.screenshot({path:path.join(out,'16-phone-multiple.png'),fullPage:true});await mobile.waitForFunction(()=>document.querySelector('#status').textContent.includes('上传成功'),null,{timeout:30000});
    // No upload button and no desktop save/next/skip click after file selection.
    await page.waitForSelector('#trim-dialog[open]',{timeout:30000});
    await page.waitForSelector('#page-library:not([hidden])',{timeout:240000});await page.waitForFunction(()=>!document.querySelector('#user-select').disabled);
    assert.equal((await page.evaluate(()=>window.studio.pendingImports())).length,1);assert.match(await page.textContent('#pending-list'),/broken.mov/);
    await page.screenshot({path:path.join(out,'20-auto-phone-result.png'),fullPage:true});
    const videos=await page.evaluate(()=>window.studio.videos());assert.equal(videos.length,2);assert.equal(videos[0].storage,'processed');assert.equal(videos[0].source_name,'golfdb-test.mp4');assert.deepEqual(videos.map(v=>v.captured_at),['2026-09-07T15:30:00.000Z','2026-09-06T15:30:00.000Z']);assert.equal(videos[1].source_name,'golfdb-test.mp4');assert.equal(videos[0].captured_source,'embedded');assert.equal(videos[0].angle_source,'auto');assert.equal(videos[0].angle,'side');
    assert.deepEqual((await fs.readdir(testDir)).filter(n=>n.startsWith('.phone-upload-')),[]);await assert.rejects(fetch(new URL(url).origin+'/'));
    const owner=await page.evaluate(()=>window.studio.currentProfile());const retained=await fs.readdir(path.join(testDir,'pending-imports',owner.id));assert.equal(retained.length,1);assert.equal(await fs.readFile(path.join(testDir,'pending-imports',owner.id,retained[0]),'utf8'),'invalid video retained for review');
    await page.click('[data-page="capture"]');await page.click('#phone-import');await page.waitForSelector('#phone-dialog[open]');const cancelledUrl=await page.inputValue('#phone-url');assert.notEqual(cancelledUrl,url);await page.click('#phone-cancel');await page.waitForFunction(()=>!document.querySelector('#user-select').disabled);await assert.rejects(fetch(new URL(cancelledUrl).origin+'/'));assert.deepEqual((await fs.readdir(testDir)).filter(n=>n.startsWith('.phone-upload-')),[]);
    await page.selectOption('#user-select',{label:'布布'});await page.waitForFunction(()=>document.querySelector('#username').textContent==='布布'&&!document.querySelector('#user-select').disabled);assert.equal((await page.evaluate(()=>window.studio.videos())).length,0);
    assert.deepEqual(await page.evaluate(()=>window.studio.pendingImports()),[]);
    assert.deepEqual(errors,[]);console.log('PASS: selecting three phone files starts upload, scan and save with zero subsequent clicks; broken middle source retained; later video imports; same names, capture dates, user isolation and phone temp cleanup. Actual iPhone Safari not exercised.');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
