const path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict');
const {_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..');
async function run(){
  const testDir=await fs.mkdtemp(path.join(root,'.test-data-')),out=path.join(root,'qa-output'),source=path.join(out,'golfdb-test.mp4'),original=await fs.readFile(source);
  const env={...process.env,SWING_STUDIO_DATA:testDir};delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({executablePath:process.env.SWING_TEST_EXE||require('electron'),args:process.env.SWING_TEST_EXE?[]:['.'],cwd:root,env});const errors=[];
  try{
    const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForSelector('#app:not([hidden])');await page.evaluate(()=>document.querySelector('#auto-import').checked=false);
    await app.evaluate(({dialog},source)=>dialog.showOpenDialog=async()=>({canceled:false,filePaths:[source]}),source);
    await page.click('#import');await page.waitForSelector('#trim-dialog[open]');
    await page.waitForFunction(()=>!document.querySelector('#trim-save').disabled,null,{timeout:120000});
    assert.ok(await page.locator('#trim-candidates option').count()>0,'Expected a candidate from actual golf fixture');
    console.log('AUTO_RANGE',await page.inputValue('#trim-start'),await page.inputValue('#trim-end'),await page.textContent('#trim-status'));
    assert.equal((await page.evaluate(()=>window.studio.videos())).length,0);
    assert.equal(await page.locator('#user-select').isDisabled(),true);
    await page.setViewportSize({width:1024,height:800});await page.screenshot({path:path.join(out,'08-auto-trim.png'),fullPage:true});
    const token=await page.evaluate(()=>document.querySelector('#trim-video').src.split('/').at(-1));
    await page.click('#trim-cancel');await page.waitForSelector('#trim-dialog[open]',{state:'hidden'});
    assert.equal((await page.evaluate(()=>window.studio.videos())).length,0);
    assert.equal(await page.evaluate(async token=>(await fetch('studio://app/import/'+token)).status,token),404);
    await page.click('#import');await page.waitForSelector('#trim-dialog[open]');await page.waitForFunction(()=>!document.querySelector('#trim-save').disabled,null,{timeout:120000});
    await page.fill('#trim-start','7');await page.fill('#trim-end','2');assert.equal(await page.locator('#trim-save').isDisabled(),true);
    await page.fill('#trim-start','1.25');await page.fill('#trim-end','5.25');await page.click('#trim-preview');await page.waitForTimeout(300);await page.evaluate(()=>document.querySelector('#trim-video').pause());
    await page.click('#trim-save');await page.waitForSelector('#page-analysis:not([hidden])',{timeout:60000});await page.waitForFunction(()=>document.querySelector('#player').readyState>=2);
    const videos=await page.evaluate(()=>window.studio.videos());assert.equal(videos.length,1);assert.equal(videos[0].ext,'.mp4');assert.ok(Math.abs(videos[0].duration-4)<.1);assert.ok(Math.abs(await page.evaluate(()=>document.querySelector('#player').duration)-4)<.1);
    assert.deepEqual(await fs.readFile(source),original);assert.deepEqual((await fs.readdir(testDir)).filter(n=>n.startsWith('.import-')),[]);
    await page.selectOption('#user-select',{label:'一二'});await page.waitForFunction(()=>document.querySelector('#username').textContent==='一二'&&!document.querySelector('#user-select').disabled);assert.equal((await page.evaluate(()=>window.studio.videos())).length,0);
    assert.deepEqual(errors,[]);console.log('PASS: actual golf auto-detection, cancellation, preview revocation, validation, 4-second physical cut, original unchanged, profile isolation');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
