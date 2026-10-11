const path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict');
const {_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..');
async function run(){
  const testDir=await fs.mkdtemp(path.join(root,'.test-data-')),out=path.join(root,'qa-output');
  const env={...process.env,SWING_STUDIO_DATA:testDir,SWING_STUDIO_TEST:'0'};delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({executablePath:process.env.SWING_TEST_EXE||require('electron'),args:process.env.SWING_TEST_EXE?[]:['.'],cwd:root,env});
  try{
    const page=await app.firstWindow();page.on('pageerror',e=>console.log('ERROR',e.message));page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE',m.text());});await page.waitForSelector('#app:not([hidden])');await page.evaluate(()=>document.querySelector('#auto-import').checked=false);
    assert.equal(await page.locator('#enable-camera').count(),0);assert.equal(await page.inputValue('#angle'),'auto');
    await page.screenshot({path:path.join(out,'13-import-home.png'),fullPage:true});
    await page.click('.session-details summary');await page.fill('#capture-title','GolfDB 研究样例（仅用于测试）');
    await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},path.join(out,'golfdb-test.mp4'));
    await page.click('#import');await page.waitForSelector('#trim-dialog[open]');await page.waitForFunction(()=>!document.querySelector('#trim-save').disabled,null,{timeout:120000});await page.fill('#trim-start','0');await page.fill('#trim-end','8.8');await page.click('#trim-save');await page.waitForSelector('#page-analysis:not([hidden])');await page.waitForFunction(()=>document.querySelector('#player').readyState>=2);
    const duration=await page.evaluate(()=>document.querySelector('#player').duration);console.log('GOLF VIDEO DURATION:',duration);
    await page.fill('#clip-end',String(Math.min(duration-.03,10)));await page.click('#analyze');await page.waitForFunction(()=>!document.querySelector('#analyze').disabled,{timeout:120000});
    let v=(await page.evaluate(()=>window.studio.videos()))[0];if(!v.analysis)throw Error(await page.textContent('#toast'));
    const detected=v.analysis.frames.filter(f=>f.p.length===33).length;assert.ok(detected>v.analysis.frames.length*.8);console.log('GOLF POSES:',detected,'/',v.analysis.frames.length,'BODY COVERAGE',v.analysis.metrics.coverage,'CANDIDATES',v.analysis.markers);
    assert.equal(await page.locator('.insight-card').count(),3);assert.match(await page.textContent('#insight-state'),/待核对/);assert.equal(v.analysis.metrics.tempo,null);
    assert.equal(await page.locator('.hogan-card').count(),5);
    assert.match(await page.textContent('#hogan-summary'),/候选时刻预览/);
    await page.click('.hogan-settings summary');await page.selectOption('#hogan-lead-side','screen-left');
    await page.waitForFunction(async()=>(await window.studio.videos())[0].analysis.hoganLeadSide==='screen-left');
    const bookEvidence=page.locator('[data-rule="lead-arm"] [data-seek]').nth(1),bookTime=+(await bookEvidence.getAttribute('data-seek'));await bookEvidence.click();await page.waitForFunction(t=>Math.abs(document.querySelector('#player').currentTime-t)<.02&&!document.querySelector('#player').seeking,bookTime);
    await assert.rejects(()=>page.evaluate(()=>window.studio.studySource('https://example.com')),/未知的教学来源/);
    await app.evaluate(({shell})=>{global.__studyLinks=[];shell.openExternal=async url=>{global.__studyLinks.push(url);};});
    await page.click('[data-study-source="book"]');assert.match((await app.evaluate(()=>global.__studyLinks))[0],/^https:\/\/www.simonandschuster.com\//);
    const evidence=page.locator('[data-insight="head"] [data-seek]').last(),target=+(await evidence.getAttribute('data-seek'));await evidence.click();await page.waitForFunction(t=>Math.abs(document.querySelector('#player').currentTime-t)<.02&&!document.querySelector('#player').seeking,target);
    await page.click('#confirm-markers');await page.waitForFunction(()=>document.querySelector('#insight-state').textContent.includes('已确认'));
    v=(await page.evaluate(()=>window.studio.videos()))[0];assert.ok(v.analysis.metrics.tempo>0);
    assert.match(await page.textContent('#hogan-summary'),/无法自动判断/);assert.equal(v.analysis.hoganLeadSide,'screen-left');
    await page.fill('#captured-at','2026-09-04T10:30');await page.click('#save-capture-time');
    await page.click('.view-details summary');await page.selectOption('#analysis-angle','side');await page.waitForFunction(async()=>(await window.studio.videos())[0].angle_source==='manual');
    v=(await page.evaluate(()=>window.studio.videos()))[0];assert.equal(v.captured_source,'manual');
    await page.setViewportSize({width:1024,height:800});await page.evaluate(()=>window.scrollTo(0,0));
    assert.ok((await page.locator('#player').boundingBox()).height>=580);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.screenshot({path:path.join(out,'14-portrait-analysis-compact.png')});
    await page.locator('#hogan-panel').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'18-hogan-checks.png')});
    // Canceling re-analysis must preserve the previous saved result.
    const saved=JSON.stringify(v.analysis);await page.click('#analyze');await page.click('#cancel-analysis');await page.waitForFunction(()=>!document.querySelector('#analyze').disabled,{timeout:120000});v=(await page.evaluate(()=>window.studio.videos()))[0];assert.equal(JSON.stringify(v.analysis),saved);
    if(v.analysis.markers.top)await page.evaluate(t=>document.querySelector('#player').currentTime=t,v.analysis.markers.top);
    await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(out,'07-golf-analysis.png')});
    await fs.writeFile(path.join(out,'golf-run.json'),JSON.stringify({pass:true,source:'https://github.com/wmcnally/golfdb/blob/master/test_video.mp4',bundled:false,duration,detected,frames:v.analysis.frames.length,coverage:v.analysis.metrics.coverage,markers:v.analysis.markers,limitations:'One research sample verifies pipeline operation, not diagnosis accuracy.'},null,2));
    assert.equal(v.angle,'side');assert.equal(v.angle_source,'manual');
    console.log('PASS: import-first home, actual golf clip analysis, provisional explanations, timestamp seek, confirmed metrics, date/view corrections, portrait layout, cancellation preserves results');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
