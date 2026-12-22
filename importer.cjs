const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { stageSource } = require('./source-archive.cjs');
const FFMPEG = path.join(__dirname,'vendor','ffmpeg.exe');
const PREVIEW_PREFIX = '.import-preview-', PREVIEW_TIMEOUT = 30*60*1000;
// Windows can hold a file briefly after the player lets go of it. A copy that
// still cannot be removed is cleaned at the next launch.
const removeDir = dir => fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
function run(args,{signal,onProgress,timeout=300000}={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(FFMPEG,['-hide_banner','-nostdin',...args],{windowsHide:true,stdio:['ignore','pipe','pipe']});
    let stderr='',stdout='',timedOut=false;
    const abort=()=>child.kill();
    const timer=setTimeout(()=>{timedOut=true;child.kill();},timeout);
    signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
    child.stderr.on('data',b=>{stderr=(stderr+b).slice(-32000);});
    child.stdout.on('data',b=>{stdout=(stdout+b).slice(-4000);const matches=[...stdout.matchAll(/out_time_us=(\d+)/g)];if(matches.length)onProgress?.(+matches.at(-1)[1]/1000000);});
    const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);};
    child.on('error',()=>{cleanup();reject(Error('无法启动本地剪辑工具，请使用完整的程序文件夹。'));});
    child.on('close',code=>{cleanup();if(signal?.aborted)reject(Error('已取消剪辑。'));else if(timedOut)reject(Error('视频处理超时，请选择较短的视频重试。'));else resolve({code,stderr});});
  });
}
function embeddedCaptureTime(stderr){
  // Read only an explicit camera/container timestamp. File birth/modified times
  // are not evidence of when the video was shot, especially after phone upload.
  const values=[...stderr.matchAll(/(?:creation_time|com\.apple\.quicktime\.creationdate)\s*:\s*(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d))/g)];
  for(const [,raw] of values){const timestamp=Date.parse(raw);if(Number.isFinite(timestamp)&&timestamp>=Date.UTC(1970,0,2)&&timestamp<=Date.now()+86400000)return new Date(timestamp).toISOString();}
  return null;
}
function parseFrameRate(stderr){
  // ffmpeg -i reports the stream rate on the Video line ("... 30 fps, ...").
  // Take the first Video stream's fps; return null when absent, never guess.
  const line=String(stderr).split('\n').find(l=>/Stream #.*Video:/.test(l));
  if(!line)return null;
  const match=line.match(/(\d+(?:\.\d+)?)\s*fps/);
  if(!match)return null;
  const fps=+match[1];
  return Number.isFinite(fps)&&fps>0&&fps<=960?fps:null;
}
async function probeInfo(file,signal){
  const {stderr}=await run(['-protocol_whitelist','file,pipe','-i',file],{signal,timeout:20000});
  const match=stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if(!match||!stderr.includes('Video:'))throw Error('无法读取视频时长，请先转换成 H.264 MP4。');
  const duration=+match[1]*3600 + +match[2]*60 + +match[3];
  if(!Number.isFinite(duration)||duration<=0)throw Error('视频没有有效画面。');
  return {duration,capturedAt:embeddedCaptureTime(stderr),fps:parseFrameRate(stderr)};
}
async function probe(file,signal){return (await probeInfo(file,signal)).duration;}
function clipRange(start,end,duration){
  if(![start,end,duration].every(Number.isFinite)||start<0||end>duration+.05||end-start<.2||end-start>20.001)throw Error('请选择视频内 0.2–20 秒的挥杆片段。');
  return {start,end:Math.min(end,duration)};
}
const REPORT_STATUSES=['saved','deferred','discarded','manual'];
const START_REASONS=['detected','clipped'],END_REASONS=['settled','lowering','review','manual'];
// Validate one renderer-supplied detection report against its clip and the
// source duration. Correspondence (count/order/index/final bounds) is checked
// here so evidence cannot be silently re-paired with a different clip later.
function validateDetectionReport(report,index,range,duration){
  if(!report||typeof report!=='object')throw Error('缺少检测报告。');
  if(report.candidateIndex!==undefined&&report.candidateIndex!==index)throw Error('检测报告与片段顺序不一致。');
  const status=report.status||'saved';
  if(!REPORT_STATUSES.includes(status))throw Error('无效的检测报告状态。');
  if(report.algorithmVersion!==null&&report.algorithmVersion!==undefined&&(typeof report.algorithmVersion!=='string'||!report.algorithmVersion||report.algorithmVersion.length>64))throw Error('检测报告缺少算法版本。');
  if(report.startReason!=null&&!START_REASONS.includes(report.startReason))throw Error('无效的检测起点原因。');
  if(report.endReason!=null&&!END_REASONS.includes(report.endReason))throw Error('无效的检测终点原因。');
  const inRange=v=>v===null||v===undefined||(Number.isFinite(+v)&&+v>=0&&+v<=duration+.05);
  for(const key of ['detectedStart','detectedEnd','beforeAt','topAt','impactProxyAt','finalStart','finalEnd'])if(!inRange(report[key]))throw Error('检测报告时间超出视频范围。');
  if(report.quality!=null&&(!Number.isFinite(+report.quality)||+report.quality<0||+report.quality>1))throw Error('检测报告质量值超出范围。');
  if(report.wrist!=null&&![15,16].includes(report.wrist))throw Error('无效的检测手腕。');
  if(report.samplingFps!=null&&(!Number.isFinite(+report.samplingFps)||+report.samplingFps<=0||+report.samplingFps>960))throw Error('无效的检测采样率。');
  if(report.aspect!=null&&(!Number.isFinite(+report.aspect)||+report.aspect<=0))throw Error('无效的检测画面比例。');
  if(report.finalStart!=null&&Math.abs(+report.finalStart-range.start)>.011)throw Error('检测报告最终起点与片段不一致。');
  if(report.finalEnd!=null&&Math.abs(+report.finalEnd-range.end)>.011)throw Error('检测报告最终终点与片段不一致。');
  if(report.corrections!==undefined&&!Array.isArray(report.corrections))throw Error('检测报告修正记录无效。');
  return {
    candidateIndex:index,status,source:report.source==='manual'?'manual':'auto',
    algorithmVersion:report.algorithmVersion??null,model:typeof report.model==='string'?report.model.slice(0,120):null,
    samplingFps:report.samplingFps??null,aspect:report.aspect??null,config:report.config??null,
    detectedStart:report.detectedStart??null,detectedEnd:report.detectedEnd??null,
    beforeAt:report.beforeAt??null,topAt:report.topAt??null,impactProxyAt:report.impactProxyAt??null,
    quality:report.quality??null,wrist:report.wrist??null,startReason:report.startReason??null,endReason:report.endReason??null,
    finalStart:report.finalStart??range.start,finalEnd:report.finalEnd??range.end,corrections:report.corrections??[],
  };
}
// Legacy/manual single-clip path: no detector ran, so record an honest
// manual report instead of fabricating detection fields.
function manualReport(index,range){
  return {candidateIndex:index,status:'manual',source:'manual',algorithmVersion:null,model:null,samplingFps:null,aspect:null,config:null,
    detectedStart:range.start,detectedEnd:range.end,beforeAt:null,topAt:null,impactProxyAt:null,quality:null,wrist:null,
    startReason:null,endReason:null,finalStart:range.start,finalEnd:range.end,corrections:[]};
}
class Importer {
  constructor(store){this.store=store;this.pending=null;this.processing=false;}
  need(token){const p=this.pending;if(!p||p.token!==token||p.owner!==this.store.needUser().id)throw Error('导入预览已失效，请重新选择视频。');return p;}
  async begin(file,metadata){
    if(this.pending)throw Error('请先完成或取消当前导入。');
    const stat=await fs.stat(file);if(!stat.isFile()||!stat.size||stat.size>2*1024**3||!['.mp4','.mov','.m4v','.webm'].includes(path.extname(file).toLowerCase()))throw Error('请选择 2 GB 以内的 MP4、MOV、M4V 或 WebM 视频。');
    const p={file,metadata,retainOriginal:this.store.retainOriginal(),owner:this.store.needUser().id,token:randomUUID(),controller:new AbortController(),progress:0};this.pending=p;
    try{const info=await probeInfo(file,p.controller.signal);p.duration=info.duration;p.capturedAt=info.capturedAt;p.fps=info.fps;this.need(p.token);return {token:p.token,name:path.basename(file),duration:p.duration,capturedAt:p.capturedAt,fps:p.fps};}
    catch(e){if(this.pending===p)this.pending=null;throw e;}
  }
  previewSource(token){const p=this.need(token);return p.previewFile||p.file;}
  // Electron cannot decode every phone format (often HEVC). Make a temporary
  // H.264 copy for viewing and scanning only: clips are still cut from the
  // original file, with the same media times.
  async preparePreview(token){
    const p=this.need(token);if(p.previewFile)return true;if(this.processing)throw Error('正在处理这个视频。');
    this.processing=true;let finish;this.idle=new Promise(resolve=>finish=resolve);p.progress=0;let dir,ready=false;
    try{
      dir=await fs.mkdtemp(path.join(this.store.root,PREVIEW_PREFIX));const output=path.join(dir,'preview.mp4');
      const result=await run(['-y','-protocol_whitelist','file,pipe','-i',p.file,'-map','0:v:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1','-vf',"scale='if(gte(iw,ih),min(1280,iw),-2)':'if(gte(iw,ih),-2,min(1280,ih))',pad=ceil(iw/2)*2:ceil(ih/2)*2",'-c:v','libx264','-preset','veryfast','-crf','21','-g','15','-pix_fmt','yuv420p','-fps_mode','vfr','-c:a','aac','-b:a','128k','-movflags','+faststart','-progress','pipe:1',output],{signal:p.controller.signal,timeout:PREVIEW_TIMEOUT,onProgress:t=>p.progress=Math.min(99,Math.round(t/p.duration*100))});
      if(result.code!==0)throw Error('无法转换这个视频，文件可能不完整。请重新从手机导出，或先转换为 H.264 MP4。');
      this.need(token);const duration=await probe(output,p.controller.signal);this.need(token);
      if(Math.abs(duration-p.duration)>Math.max(.5,p.duration*.01))throw Error('转换后的时长与原视频不一致，已停止，请先转换为 H.264 MP4。');
      p.previewDir=dir;p.previewFile=output;ready=true;return true;
    }finally{try{if(!ready&&dir)await removeDir(dir);}finally{this.processing=false;finish();}}
  }
  discardPreview(p){if(!p?.previewDir)return;const dir=p.previewDir;p.previewDir=p.previewFile=null;const previous=this.idle||Promise.resolve();this.idle=previous.then(()=>removeDir(dir));}
  // Left behind only if the app was closed or killed while a copy was in use.
  async removeStalePreviews(){for(const name of await fs.readdir(this.store.root))if(name.startsWith(PREVIEW_PREFIX))await removeDir(path.join(this.store.root,name));}
  async commit(token,start,end){return (await this.commitBatch(token,[{start,end}]))[0];}
  async commitBatch(token,ranges,reports){
    const p=this.need(token);if(this.processing)throw Error('正在保存片段。');
    if(!Array.isArray(ranges)||!ranges.length||ranges.length>100)throw Error('请选择 1–100 个挥杆片段。');
    if(reports!==undefined&&reports!==null&&(!Array.isArray(reports)||reports.length!==ranges.length))throw Error('检测报告与片段数量不一致。');
    const selected=ranges.map((r,i)=>{
      const range=clipRange(r?.start,r?.end,p.duration);
      if(r.view){
        if(!['face','side','dtl','other','unknown'].includes(r.view.angle)||!['auto','manual'].includes(r.view.source))throw Error('无效的拍摄机位。');
        range.view={angle:r.view.angle,source:r.view.source,reason:typeof r.view.reason==='string'?r.view.reason.slice(0,240):''};
      }
      // Keep each report attached to its own range before sorting, so the
      // candidate<->clip pairing survives the sort below.
      range.report=reports?validateDetectionReport(reports[i],i,range,p.duration):manualReport(i,range);
      return range;
    }).sort((a,b)=>a.start-b.start);
    for(let i=1;i<selected.length;i++)if(Math.abs(selected[i].start-selected[i-1].start)<.02&&Math.abs(selected[i].end-selected[i-1].end)<.02)throw Error('有重复片段，请取消重复选择。');
    this.processing=true;let finish;this.idle=new Promise(resolve=>finish=resolve);p.progress=0;p.completed=0;p.total=selected.length;let dir,archived,committed=false;
    try{
      dir=await fs.mkdtemp(path.join(this.store.root,'.import-'));const clips=[];
      for(const [index,range] of selected.entries()){
        if(p.controller.signal.aborted)throw Error('已取消剪辑，本批次未保存。');
        this.need(token);const output=path.join(dir,'clip-'+index+'.mp4'),thumbnail=path.join(dir,'clip-'+index+'.jpg');
        const result=await run(['-y','-protocol_whitelist','file,pipe','-ss',String(range.start),'-i',p.file,'-t',String(range.end-range.start),'-map','0:v:0','-map','0:a:0?','-map_metadata','-1',...(p.capturedAt?['-metadata','creation_time='+p.capturedAt]:[]),'-map_chapters','-1','-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2','-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p','-fps_mode','vfr','-c:a','aac','-b:a','160k','-movflags','+faststart','-progress','pipe:1',output],{signal:p.controller.signal,onProgress:t=>p.progress=Math.min(99,Math.round((index+Math.min(1,t/(range.end-range.start)))/selected.length*100))});
        if(result.code!==0)throw Error('剪辑失败，本批次未保存。请检查视频是否完整或换用 H.264 MP4。');
        this.need(token);const duration=await probe(output,p.controller.signal);
        const thumb=await run(['-y','-i',output,'-frames:v','1','-vf','scale=384:-2','-q:v','4',thumbnail],{signal:p.controller.signal});
        if(thumb.code!==0)throw Error('生成预览图失败，本批次未保存。');
        clips.push({file:output,thumbnail,duration,...range});p.completed=index+1;
      }
      if(p.retainOriginal||p.retainedSourceId)archived=await stageSource(this.store,p.file,p.originalName||path.basename(p.file),p.controller.signal);
      this.need(token);if(p.controller.signal.aborted)throw Error('已取消剪辑。');
      const ids=this.store.saveProcessedBatch(clips,{...p.metadata,captured_at:p.capturedAt,captured_source:p.capturedAt?'embedded':'unknown',source_fps:p.fps??null},p.originalName||path.basename(p.file),archived?.record);
      committed=true;this.pending=null;this.discardPreview(p);return ids;
    }finally{try{if(!committed&&archived?.newFile)await fs.rm(archived.newFile,{force:true});if(dir)await fs.rm(dir,{recursive:true,force:true});}finally{this.processing=false;finish();}}
  }
  cancel(token){const p=this.need(token);p.controller.abort();this.pending=null;this.discardPreview(p);}
  close(){const p=this.pending;p?.controller.abort();this.pending=null;this.discardPreview(p);}
  whenIdle(){return this.idle||Promise.resolve();}
}
module.exports={Importer,clipRange,probe,probeInfo,embeddedCaptureTime,parseFrameRate,validateDetectionReport,manualReport};
