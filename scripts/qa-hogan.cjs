const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const {Store}=require('../store.cjs');
async function run(){
  const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(root,'.test-data-')),store=new Store(dir);
  const id=store.save(path.join(root,'qa-output/golfdb-test.mp4'),'.mp4',{title:'Hogan 学习检查 · 公开测试样例',angle:'side',club:'7号铁',setup:'test',duration:8.8});
  const analysis=JSON.parse(fs.readFileSync(path.join(root,'qa-output/golf-keypoints-current.json'),'utf8'));
  store.update(id,{analysis});store.db.close();
  const env={...process.env,SWING_STUDIO_DATA:dir};delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({executablePath:process.env.SWING_TEST_EXE||require('electron'),args:process.env.SWING_TEST_EXE?[]:['.'],cwd:root,env});
  try{
    const page=await app.firstWindow();await page.waitForSelector('#app:not([hidden])');await page.click('[data-page="library"]');await page.click('[data-video]');
    await page.waitForSelector('.hogan-card');assert.equal(await page.locator('.hogan-card').count(),5);
    assert.ok((await page.textContent('header .badge')).includes(require('../package.json').version));
    assert.equal(await page.getAttribute('[data-rule="lead-arm"]','data-status'),'unavailable');
    await page.setViewportSize({width:1024,height:800});
    await page.locator('[data-rule="knees"]').scrollIntoViewIfNeeded();
    const overflow=await page.evaluate(()=>[...document.querySelectorAll('.hogan-card p')].filter(p=>p.getBoundingClientRect().right>document.querySelector('#hogan-panel').getBoundingClientRect().right||p.scrollWidth>p.clientWidth+1).map(p=>p.textContent));assert.deepEqual(overflow,[]);
    await page.click('.hogan-settings summary');await page.selectOption('#hogan-lead-side','screen-right');
    await page.waitForFunction(async()=>(await window.studio.videos())[0].analysis.hoganLeadSide==='screen-right');
    await page.click('.hogan-settings summary');await page.locator('[data-rule="lead-arm"] [data-seek]').nth(1).click();
    await page.locator('[data-rule="knees"]').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(root,'qa-output/19-hogan-final.png')});
    await page.reload();await page.waitForSelector('#app:not([hidden])');await page.click('[data-page="library"]');await page.click('[data-video]');assert.equal(await page.inputValue('#hogan-lead-side'),'screen-right');
    console.log('PASS: old cached analysis renders rules without inference; final layout has no overflow; lead arm setting persists across reload');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
