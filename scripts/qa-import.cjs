const path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..');
async function run(){
  const testDir=await fs.mkdtemp(path.join(root,'.test-data-')),out=path.join(root,'qa-output'),source=path.join(testDir,'landscape.mp4');
  execFileSync(path.join(root,'vendor/ffmpeg.exe'),['-hide_banner','-loglevel','error','-f','lavfi','-i','color=green:s=640x360:r=30:d=1.2','-c:v','libx264','-metadata','creation_time=2026-09-01T12:30:00Z',source],{windowsHide:true});
  const env={...process.env,SWING_STUDIO_DATA:testDir};delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({executablePath:process.env.SWING_TEST_EXE||require('electron'),args:process.env.SWING_TEST_EXE?[]:['.'],cwd:root,env});const errors=[];
  try{
    const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForSelector('#app:not([hidden])');await page.evaluate(()=>document.querySelector('#auto-import').checked=false);
    assert.equal(await page.locator('#camera').count(),0);assert.equal(await page.inputValue('#angle'),'auto');
    await page.setViewportSize({width:1024,height:800});await page.screenshot({path:path.join(out,'15-home-compact.png')});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.click('.session-details summary');await page.selectOption('#angle','face');
    await app.evaluate(({dialog},file)=>dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]}),source);
    async function importClip(){await page.click('#import');await page.waitForSelector('#trim-dialog[open]');await page.waitForFunction(()=>!document.querySelector('#trim-save').disabled,null,{timeout:120000});await page.click('#trim-save');await page.waitForSelector('#page-analysis:not([hidden])');await page.waitForFunction(()=>document.querySelector('#player').readyState>=2);}
    await importClip();let videos=await page.evaluate(()=>window.studio.videos()),id=videos[0].id;assert.equal(videos[0].captured_at,'2026-09-01T12:30:00.000Z');
    await page.fill('#clip-end','1');await page.click('#analyze');await page.waitForFunction(()=>!document.querySelector('#analyze').disabled,null,{timeout:120000});
    videos=await page.evaluate(()=>window.studio.videos());assert.equal(videos[0].analysis.metrics.tempo,null);assert.equal(await page.locator('.insight-card').count(),0);
    await page.fill('#notes','新的导入首页测试');await page.click('#save-notes');await page.click('#reference');
    await page.click('[data-page="capture"]');await importClip();await page.click('#open-compare');await page.waitForSelector('#page-compare:not([hidden])');await page.click('#compare-play');await page.click('#compare-pause');
    await page.click('[data-page="library"]');assert.equal(await page.locator('.video-card').count(),2);await page.locator(`[data-video="${id}"]`).click();
    const exported=path.join(out,'exported-import.mp4');await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});dialog.showMessageBox=async()=>({response:1});},exported);
    await page.click('#export-video');await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('已导出'));assert.ok((await fs.stat(exported)).size>1000);
    await page.click('#delete-video');await page.waitForFunction(async()=>(await window.studio.videos()).length===1);
    const retained=(await page.evaluate(()=>window.studio.videos()))[0].id;await page.selectOption('#user-select',{label:'一二'});await page.waitForFunction(()=>document.querySelector('#username').textContent==='一二'&&!document.querySelector('#user-select').disabled);
    assert.equal((await page.evaluate(()=>window.studio.videos())).length,0);assert.equal(await page.evaluate(async id=>(await fetch('studio://app/media/'+id)).status,retained),404);
    await page.reload();await page.waitForSelector('#app:not([hidden])');assert.equal(await page.textContent('#username'),'一二');assert.deepEqual(errors,[]);
    console.log('PASS: import-first home, landscape import/analysis, capture metadata, no-person rejection, notes, comparison, export/delete, profile isolation and restart');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
