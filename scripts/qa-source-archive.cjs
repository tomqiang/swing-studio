const path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..');
async function run(){
  const testDir=await fs.mkdtemp(path.join(root,'.test-data-source-ui-')),source=path.join(testDir,'original.mp4');
  execFileSync(path.join(root,'vendor/ffmpeg.exe'),['-hide_banner','-loglevel','error','-f','lavfi','-i','color=green:s=160x120:r=30:d=2','-c:v','libx264',source],{windowsHide:true});
  const env={...process.env,SWING_STUDIO_DATA:testDir};delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({executablePath:require('electron'),args:['.'],cwd:root,env});const errors=[];
  try{
    const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForSelector('#app:not([hidden])');
    assert.equal(await page.isChecked('#retain-original'),false);await page.check('#retain-original');
    await page.waitForFunction(()=>window.studio.retainOriginal());await page.evaluate(()=>document.querySelector('#auto-import').checked=false);
    await app.evaluate(({dialog},file)=>dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]}),source);
    await page.click('#import');await page.waitForSelector('#trim-dialog[open]');await page.waitForFunction(()=>!document.querySelector('#trim-save').disabled,null,{timeout:120000});await page.click('#trim-save');
    await page.waitForSelector('#page-analysis:not([hidden])');await page.waitForSelector('#rescan-source:not([hidden])');
    const clip=(await page.evaluate(()=>window.studio.videos()))[0];const archive=await page.evaluate(id=>window.studio.sourceInfo(id),clip.id);
    const retained=path.join(testDir,archive.relative_path);assert.deepEqual(await fs.readFile(retained),await fs.readFile(source));await fs.unlink(source);
    await page.click('#rescan-source');await page.waitForSelector('#trim-dialog[open]');await page.waitForSelector('#trim-history:not([hidden])');assert.match(await page.textContent('#trim-history'),/重新扫描不会改写历史/);
    await page.waitForFunction(()=>!document.querySelector('#trim-cancel').disabled,null,{timeout:120000});await page.click('#trim-cancel');await page.waitForSelector('#trim-dialog[open]',{state:'hidden'});
    assert.equal((await page.evaluate(()=>window.studio.videos())).length,1);
    await app.evaluate(({dialog})=>dialog.showMessageBox=async()=>({response:1}));await page.click('#delete-video');await page.waitForFunction(async()=>(await window.studio.videos()).length===0);assert.ok((await fs.stat(retained)).size>0);
    await page.selectOption('#user-select',{label:'一二'});await page.waitForFunction(()=>document.querySelector('#username').textContent==='一二'&&!document.querySelector('#user-select').disabled);assert.equal(await page.isChecked('#retain-original'),false);
    await page.selectOption('#user-select',{label:'布布'});await page.waitForFunction(()=>document.querySelector('#username').textContent==='布布'&&!document.querySelector('#user-select').disabled);await page.reload();await page.waitForSelector('#app:not([hidden])');assert.equal(await page.isChecked('#retain-original'),true);
    assert.deepEqual(errors,[]);console.log('PASS: archive preference, import, input removal, rescan/history, cancel, deletion retention, user isolation and reload');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});

