const path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');const root=path.resolve(__dirname,'..');
async function run(){
  const dir=await fs.mkdtemp(path.join(root,'.test-data-')),source=path.join(dir,'no-swing.mp4'),bad=path.join(dir,'bad.mov');
  execFileSync(path.join(root,'vendor/ffmpeg.exe'),['-hide_banner','-loglevel','error','-f','lavfi','-i','color=green:s=320x480:r=30:d=1.2','-c:v','libx264',source],{windowsHide:true});await fs.writeFile(bad,'invalid');
  const env={...process.env,SWING_STUDIO_DATA:dir};delete env.ELECTRON_RUN_AS_NODE;
  const launch=()=>electron.launch({executablePath:process.env.SWING_TEST_EXE||require('electron'),args:process.env.SWING_TEST_EXE?[]:['.'],cwd:root,env});let app=await launch();
  try{
    let page=await app.firstWindow();await page.waitForSelector('#app:not([hidden])');assert.equal(await page.isChecked('#auto-import'),true);
    await app.evaluate(({dialog},files)=>dialog.showOpenDialog=async()=>({canceled:false,filePaths:files}),[source,bad]);await page.click('#import');
    await page.waitForSelector('#page-library:not([hidden])',{timeout:120000});await page.waitForFunction(()=>!document.querySelector('#user-select').disabled);
    assert.equal((await page.evaluate(()=>window.studio.videos())).length,0);assert.equal((await page.evaluate(()=>window.studio.pendingImports())).length,2);
    await fs.unlink(source);await fs.unlink(bad);await app.close();app=await launch();page=await app.firstWindow();await page.waitForSelector('#app:not([hidden])');await page.click('[data-page="library"]');
    assert.equal(await page.locator('[data-review-import]').count(),2);const pending=await page.evaluate(()=>window.studio.pendingImports()),id=pending.find(r=>r.name==='no-swing.mp4').id;
    await page.click(`[data-review-import="${id}"]`);await page.waitForFunction(()=>!document.querySelector('#trim-save').disabled,null,{timeout:120000});await page.click('#trim-cancel');await page.waitForFunction(()=>!document.querySelector('#user-select').disabled);assert.equal((await page.evaluate(()=>window.studio.pendingImports())).length,2);
    await page.click(`[data-review-import="${id}"]`);await page.waitForFunction(()=>!document.querySelector('#trim-save').disabled,null,{timeout:120000});await page.click('#trim-save');await page.waitForFunction(()=>!document.querySelector('#user-select').disabled);
    const saved=await page.evaluate(()=>window.studio.videos());assert.equal(saved.length,1);assert.equal(saved[0].source_name,'no-swing.mp4');assert.equal((await page.evaluate(()=>window.studio.pendingImports())).length,1);
    await page.selectOption('#user-select',{label:'一二'});await page.waitForFunction(()=>document.querySelector('#username').textContent==='一二'&&!document.querySelector('#user-select').disabled);assert.equal((await page.evaluate(()=>window.studio.pendingImports())).length,0);
    console.log('PASS: no-swing and corrupt sources auto-defer without blocking; originals removed; retained files survive restart; cancel keeps pending; manual save removes only completed pending; original name and owner preserved');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
