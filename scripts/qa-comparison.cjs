const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {Store}=require('../store.cjs'),{_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..');
async function run(){
  const dir=fs.mkdtempSync(path.join(root,'.test-data-comparison-')),source=path.join(dir,'source.mp4');
  execFileSync(path.join(root,'vendor/ffmpeg.exe'),['-hide_banner','-loglevel','error','-f','lavfi','-i','color=green:s=240x400:r=30:d=3','-c:v','libx264',source],{windowsHide:true});
  const store=new Store(dir),ids=[];
  for(const m of [{title:'当前视频',angle:'face',club:'7',setup:'室内',captured_at:'2026-10-01T12:00:00Z'},{title:'不同机位球杆的新视频',angle:'dtl',club:'Driver',setup:'练习场',captured_at:'2026-10-10T12:00:00Z'},{title:'机位和时间未知',angle:'unknown',club:'PW',setup:'其他'},{title:'同机位不同拍摄标记',angle:'face',club:'7',setup:'室外'}])ids.push(store.save(source,'.mp4',m));
  store.selectProfile(store.profiles()[1].id);const privateId=store.save(source,'.mp4',{title:'另一档案独立视频',angle:'face'});store.selectProfile(store.profiles()[0].id);store.close();
  const env={...process.env,SWING_STUDIO_DATA:dir};delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({executablePath:process.env.SWING_TEST_EXE||require('electron'),args:process.env.SWING_TEST_EXE?[]:['.'],cwd:root,env}),errors=[];
  try{
    const page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForSelector('#app:not([hidden])');
    async function open(id){await page.click('[data-page="library"]');await page.locator(`[data-video="${id}"]`).click();await page.waitForSelector('#page-analysis:not([hidden])');await page.waitForFunction(()=>document.querySelector('#player').readyState>=2);}
    await open(ids[0]);assert.deepEqual((await page.locator('#compare-select option').evaluateAll(nodes=>nodes.map(n=>n.value))).sort(),ids.slice(1).sort());
    for(const id of ids.slice(1)){
      await page.selectOption('#compare-select',id);await page.click('#open-compare');await page.waitForSelector('#page-compare:not([hidden])');await page.waitForFunction(()=>['compare-a','compare-b'].every(id=>document.getElementById(id).readyState>=2));
      assert.match(await page.textContent('#compare-title-b'),/^所选 ·/);assert.equal(await page.textContent('#compare-mode'),'按视频起点对齐');await page.click('#compare-play');await page.waitForFunction(()=>!document.querySelector('#compare-a').paused&&!document.querySelector('#compare-b').paused);await page.click('#compare-pause');await page.click('#back-analysis');
    }
    await open(ids[2]);assert.equal(await page.isDisabled('#open-compare'),false);
    const fonts=await page.evaluate(()=>({note:getComputedStyle(document.querySelector('#insight-summary')).fontSize,caption:getComputedStyle(document.querySelector('#stage-panel .caption')).fontSize}));assert.deepEqual(fonts,{note:'18px',caption:'16px'});
    for(const width of [1440,1024]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
    fs.mkdirSync(path.join(root,'qa-output'),{recursive:true});await page.screenshot({path:path.join(root,'qa-output','comparison-larger-text.png')});
    await page.selectOption('#user-select',{label:'一二'});await page.waitForFunction(()=>document.querySelector('#username').textContent==='一二'&&!document.querySelector('#user-select').disabled);await open(privateId);assert.equal(await page.isDisabled('#open-compare'),true);assert.equal(await page.locator('#compare-select option').count(),1);assert.equal(await page.inputValue('#compare-select'),'');assert.deepEqual(errors,[]);
    console.log('PASS: all same-profile clips selectable across angles/clubs/setup/date, unknown-angle current clip, playback, larger copy, responsive layout and profile isolation.');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
