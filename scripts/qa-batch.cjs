const path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..');
async function run(){
  const testDir=await fs.mkdtemp(path.join(root,'.test-data-')),out=path.join(root,'qa-output'),source=path.join(testDir,'two-swings.mp4');
  execFileSync(path.join(root,'vendor/ffmpeg.exe'),['-hide_banner','-loglevel','error','-stream_loop','1','-i',path.join(out,'golfdb-test.mp4'),'-c','copy',source],{windowsHide:true});
  const original=await fs.readFile(source),env={...process.env,SWING_STUDIO_DATA:testDir};delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({executablePath:process.env.SWING_TEST_EXE||require('electron'),args:process.env.SWING_TEST_EXE?[]:['.'],cwd:root,env});const errors=[];
  try{
    const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForSelector('#app:not([hidden])');await page.evaluate(()=>document.querySelector('#auto-import').checked=false);
    await app.evaluate(({dialog},source)=>dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]}),source);
    await page.click('#import');await page.waitForSelector('#trim-dialog[open]');await page.waitForFunction(()=>!document.querySelector('#trim-save-all').disabled,null,{timeout:120000});
    assert.equal(await page.locator('#trim-batch-list input').count(),2);assert.match(await page.textContent('#trim-save-all'),/2/);
    await page.fill('#trim-start','1.25');await page.fill('#trim-end','5.25');await page.click('[data-edit="1"]');await page.click('[data-edit="0"]');assert.equal(await page.inputValue('#trim-start'),'1.25');assert.equal(await page.inputValue('#trim-end'),'5.25');
    await page.locator('[data-include="1"]').uncheck();assert.match(await page.textContent('#trim-save-all'),/1/);await page.locator('[data-include="1"]').check();
    await page.click('#trim-add');assert.equal(await page.locator('#trim-batch-list input').count(),3);await page.locator('[data-include="2"]').uncheck();await page.click('[data-edit="0"]');
    await page.setViewportSize({width:1024,height:800});await page.screenshot({path:path.join(out,'09-batch-selection.png'),fullPage:true});const saveBox=await page.locator('#trim-save-all').boundingBox();assert.ok(saveBox.y+saveBox.height<=800,'Batch save should stay visible');
    await page.click('#trim-save-all');await page.waitForSelector('#page-library:not([hidden])',{timeout:60000});
    let videos=await page.evaluate(()=>window.studio.videos());assert.equal(videos.length,2);const first=videos.find(v=>v.source_start===1.25);assert.ok(Math.abs(first.duration-4)<.1);
    assert.ok(videos.every(v=>v.storage==='processed'&&v.thumbnail===1));assert.equal(videos[0].batch_id,videos[1].batch_id);assert.deepEqual(await fs.readFile(source),original);
    const folder=path.join(testDir,'processed',first.user_id);assert.equal((await fs.readdir(folder)).filter(n=>n.endsWith('.mp4')).length,2);assert.equal((await fs.readdir(folder)).filter(n=>n.endsWith('.jpg')).length,2);
    assert.equal(await page.locator('.video-card img').count(),2);assert.equal(await page.locator('.video-card video').count(),0);await page.waitForFunction(()=>[...document.querySelectorAll('.video-card img')].every(i=>i.complete&&i.naturalWidth>0));
    // The input is a generated test fixture. Moving it proves cached clips are independent.
    await fs.rename(source,path.join(testDir,'original-moved.mp4'));
    const requests=[];page.on('request',r=>requests.push(r.url()));await page.reload();await page.waitForSelector('#app:not([hidden])');await page.click('[data-page="library"]');await page.waitForFunction(()=>[...document.querySelectorAll('.video-card img')].length===2&&[...document.querySelectorAll('.video-card img')].every(i=>i.complete&&i.naturalWidth>0));
    assert.equal(requests.filter(u=>u.includes('/media/')||u.includes('/import/')).length,0);
    await page.screenshot({path:path.join(out,'10-processed-library.png'),fullPage:true});
    await page.locator(`[data-video="${first.id}"]`).click();await page.waitForFunction(()=>document.querySelector('#player').readyState>=2);assert.ok(Math.abs(await page.evaluate(()=>document.querySelector('#player').duration)-4)<.1);
    await page.selectOption('#user-select',{label:'一二'});await page.waitForFunction(()=>document.querySelector('#username').textContent==='一二'&&!document.querySelector('#user-select').disabled);assert.equal((await page.evaluate(()=>window.studio.videos())).length,0);
    assert.equal(await page.evaluate(async id=>(await fetch('studio://app/thumbnail/'+id)).status,first.id),404);
    assert.deepEqual(errors,[]);console.log('PASS: two swings detected, per-clip edits retained, inclusion toggles, batch MP4/JPG persistence, image-only library reload, moved source playback, profile isolation');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
