const path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..');
async function run(){
  const dir=await fs.mkdtemp(path.join(root,'.test-data-')),source=path.join(dir,'first.mp4'),bad=path.join(dir,'broken.mov'),second=path.join(dir,'second.mp4'),last=path.join(dir,'last.mp4');
  execFileSync(path.join(root,'vendor/ffmpeg.exe'),['-hide_banner','-loglevel','error','-f','lavfi','-i','color=green:s=320x480:r=30:d=1','-c:v','libx264','-metadata','creation_time=2026-09-01T00:00:00Z',source],{windowsHide:true});
  await fs.writeFile(bad,'not a video');await fs.copyFile(source,second);await fs.copyFile(source,last);const original=await fs.readFile(source);
  const env={...process.env,SWING_STUDIO_DATA:dir};delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({executablePath:process.env.SWING_TEST_EXE||require('electron'),args:process.env.SWING_TEST_EXE?[]:['.'],cwd:root,env});const errors=[];
  try{
    const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForSelector('#app:not([hidden])');await page.evaluate(()=>document.querySelector('#auto-import').checked=false);
    await app.evaluate(({dialog},files)=>dialog.showOpenDialog=async(_win,options)=>{if(!options.properties.includes('multiSelections'))throw Error('multi-selection missing');return {canceled:false,filePaths:files};},[source,bad,second,last]);
    await page.click('#import');await page.waitForFunction(()=>document.querySelector('#trim-queue').textContent.includes('1 / 4')&&!document.querySelector('#trim-save').disabled,null,{timeout:120000});
    await page.click('#trim-save');await page.waitForFunction(()=>document.querySelector('#trim-queue').textContent.includes('2 / 4'));assert.match(await page.textContent('#trim-status'),/跳过/);assert.equal(await page.locator('#trim-save').isDisabled(),true);
    assert.equal((await page.evaluate(()=>window.studio.videos())).length,1);await page.click('#trim-cancel');
    await page.waitForFunction(()=>document.querySelector('#trim-queue').textContent.includes('3 / 4')&&!document.querySelector('#trim-save').disabled,null,{timeout:120000});await page.click('#trim-save');
    await page.waitForFunction(()=>document.querySelector('#trim-queue').textContent.includes('4 / 4'));await page.click('#trim-stop-all');
    await page.waitForSelector('#page-library:not([hidden])');await page.waitForFunction(()=>!document.querySelector('#user-select').disabled);
    const saved=await page.evaluate(()=>window.studio.videos());assert.equal(saved.length,2);assert.deepEqual(saved.map(v=>v.source_name).sort(),['first.mp4','second.mp4']);assert.deepEqual(await fs.readFile(source),original);
    assert.deepEqual((await fs.readdir(dir)).filter(n=>n.startsWith('.import-')),[]);
    await page.selectOption('#user-select',{label:'一二'});await page.waitForFunction(()=>document.querySelector('#username').textContent==='一二'&&!document.querySelector('#user-select').disabled);assert.equal((await page.evaluate(()=>window.studio.videos())).length,0);
    assert.deepEqual(errors,[]);console.log('PASS: native multi-selection, save/advance, unreadable source/skip, stop remainder preserves saved clips, cleanup and recipient lock');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
