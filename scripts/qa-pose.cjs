const path=require('node:path'),fs=require('node:fs/promises'),assert=require('node:assert/strict');
const {_electron:electron}=require(process.env.PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(__dirname,'..');
async function run(){
  const testDir=await fs.mkdtemp(path.join(root,'.test-data-')),out=path.join(root,'qa-output');
  const env={...process.env,SWING_STUDIO_DATA:testDir,SWING_STUDIO_TEST:'0'};delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({executablePath:process.env.SWING_TEST_EXE||require('electron'),args:process.env.SWING_TEST_EXE?[]:['.'],cwd:root,env});
  try{
    const page=await app.firstWindow();page.on('console',m=>{if(m.type()==='error')console.log(m.text());});
    await page.waitForSelector('#app:not([hidden])');
    const image=(await fs.readFile(path.join(out,'pose-fixture.jpg'))).toString('base64');
    const bytes=await page.evaluate(async image=>{
      const img=new Image();img.src='data:image/jpeg;base64,'+image;await img.decode();
      const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;const ctx=canvas.getContext('2d');
      ctx.drawImage(img,0,0);const stream=canvas.captureStream(30);const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'});const chunks=[];
      const finished=new Promise(r=>{recorder.ondataavailable=e=>chunks.push(e.data);recorder.onstop=r;});recorder.start();
      for(let i=0;i<60;i++){ctx.drawImage(img,0,0);await new Promise(r=>setTimeout(r,34));}recorder.stop();await finished;stream.getTracks().forEach(t=>t.stop());return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    },image);
    const fixture=path.join(out,'human-pose-fixture.webm');await fs.writeFile(fixture,Buffer.from(bytes));
    await app.evaluate(({dialog},file)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]});},fixture);
    await page.click('#import');await page.waitForSelector('#page-analysis:not([hidden])');await page.waitForFunction(()=>document.querySelector('#player').readyState>=2&&document.querySelector('#clip-end').value!=='10');
    await page.fill('#clip-end','1.5');await page.click('#analyze');await page.waitForFunction(()=>!document.querySelector('#analyze').disabled,{timeout:120000});
    let records=await page.evaluate(()=>window.studio.videos());const analysis=records[0].analysis;if(!analysis)throw Error(await page.textContent('#toast'));
    const identified=analysis.frames.filter(f=>f.p.length===33).length;assert.ok(identified>35,`Only ${identified} detected frames`);console.log('BODY LANDMARKS:',identified,'of',analysis.frames.length,'frames, coverage',analysis.metrics.coverage);
    await page.waitForFunction(()=>!document.querySelector('#player').seeking);
    for(const [key,time]of [['address',.1],['top',.6],['impact',1.2]]){await page.evaluate(t=>{document.querySelector('#player').currentTime=t;},time);await page.waitForTimeout(300);console.log('SEEK',key,await page.evaluate(()=>({time:document.querySelector('#player').currentTime,seeking:document.querySelector('#player').seeking,duration:document.querySelector('#player').duration})));await page.waitForFunction(t=>Math.abs(document.querySelector('#player').currentTime-t)<.01&&!document.querySelector('#player').seeking,time);await page.click(`[data-marker="${key}"]`);}
    await page.click('#confirm-markers');await page.waitForTimeout(300);records=await page.evaluate(()=>window.studio.videos());assert.equal(records[0].analysis.markers.confirmed,true);assert.ok(records[0].analysis.metrics.tempo!==null);assert.ok(records[0].analysis.metrics.headTravel!==null);
    await page.screenshot({path:path.join(out,'05-analysis-fixture.png'),fullPage:true});
    // Resizing exercises the compact desktop layout without creating any real user records.
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1024,800));await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:path.join(out,'06-compact.png'),fullPage:true});
    await fs.writeFile(path.join(out,'pose-run.json'),JSON.stringify({pass:true,fixture:'Google mediapipe-assets/pose.jpg, static image encoded to video; not a golf swing',identified,frames:analysis.frames.length,metrics:records[0].analysis.metrics},null,2));
    console.log('PASS: real pose detection, manual stage confirmation, measured metrics, compact desktop layout');
  }finally{await app.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
