import { detectSwingRanges, DETECTION_VERSION, DETECTION_CONFIG } from './swing-detection.mjs';
import { detectView, angleName } from './view-detection.mjs';
import { automaticImportPlan, alreadySaved } from './auto-import.mjs';
import { withPreroll } from './clip-preroll.mjs';
const $=id=>document.getElementById(id),api=window.studio;
const clock=t=>`${Math.floor(t/60)}:${(t%60).toFixed(2).padStart(5,'0')}`;
function seek(video,t){return new Promise((resolve,reject)=>{
  if(Math.abs(video.currentTime-t)<.015&&video.readyState>=2){resolve();return;}
  const timer=setTimeout(()=>{cleanup();reject(Error('视频定位超时，请手动选择片段或转换为 H.264 MP4。'));},8000);
  const cleanup=()=>{clearTimeout(timer);video.removeEventListener('seeked',done);};
  const done=()=>{cleanup();Math.abs(video.currentTime-t)<.15?resolve():reject(Error('视频不能准确定位，请转换为 H.264 MP4。'));};video.addEventListener('seeked',done);video.currentTime=t;
});}
export async function trimImport(metadata,preparedSource=null,{automatic=false}={}){
  const source=preparedSource||await api.importVideo(metadata);if(!source)return null;
  let evidence=$('trim-history');if(!evidence){evidence=document.createElement('details');evidence.id='trim-history';$('trim-name').after(evidence);}evidence.replaceChildren();evidence.hidden=!source.previousReports?.length;
  if(source.previousReports?.length){const summary=document.createElement('summary');summary.textContent='历史检测记录（原片秒数；重新扫描不会改写历史）';evidence.append(summary);for(const r of source.previousReports){const line=document.createElement('p');line.className='caption';line.textContent=`${r.algorithm_version||'人工'} · 检测 ${r.detected_start??'未知'}–${r.detected_end??'未知'} s · 保存 ${r.final_start??'未知'}–${r.final_end??'未知'} s · ${r.start_reason||''}/${r.end_reason||''}`;evidence.append(line);}}
  const dialog=$('trim-dialog'),video=$('trim-video');let closed=false,scanning=false,saving=false,scanCancelled=false,worker,sequence=0,preview=false,ready=false,candidates=[],active=-1,poll;
  let finish;const result=new Promise(resolve=>finish=resolve);
  const controller=new AbortController(),signal=controller.signal;
  let scannedFrames=[];
  let scanAspect=null;
  const SCAN_FPS=12, POSE_MODEL='pose_landmarker_full';
  // Build the persistable detection report for one candidate. Raw detected_*
  // values always come from the snapshot taken at scan time; user edits only
  // ever land in final_* and corrections. Manual ranges get an honest manual
  // report: every automatic event field stays null.
  function buildReport(candidate,index,status){
    const manual=!candidate||candidate.manual===true||candidate.startReason===undefined;
    const detectedStart=manual?(candidate?candidate.start:null):candidate.detected.start;
    const detectedEnd=manual?(candidate?candidate.end:null):candidate.detected.end;
    return {
      candidateIndex:index,
      status:manual&&status==='saved'?'manual':status,
      source:manual?'manual':'auto',
      algorithmVersion:manual?null:DETECTION_VERSION,
      model:manual?null:POSE_MODEL,
      samplingFps:manual?null:SCAN_FPS,
      aspect:scanAspect,
      config:manual?null:DETECTION_CONFIG,
      detectedStart,detectedEnd,
      beforeAt:manual?null:(candidate.before??null),
      topAt:manual?null:(candidate.top??null),
      impactProxyAt:manual?null:(candidate.impact??null),
      impactProxy:!manual,
      quality:manual?null:(candidate.quality??null),
      wrist:manual?null:(candidate.wrist??null),
      startReason:manual?null:candidate.startReason,
      endReason:manual?null:(candidate.detected.endReason??candidate.endReason),
      finalStart:candidate?candidate.start:null,
      finalEnd:candidate?candidate.end:null,
      corrections:manual?[]:(candidate.corrections||[]),
    };
  }
  function trackCorrection(candidate,field,to){
    if(!candidate.detected)return;const list=candidate.corrections||(candidate.corrections=[]);const from=list.find(c=>c.field===field&&c.reason==='clip-preroll-media-1')?.to??candidate.detected[field];
    const prev=list.find(c=>c.field===field&&c.reason.startsWith('manual_'));
    if(Math.abs(from-to)<.005){if(prev)list.splice(list.indexOf(prev),1);return;}
    if(prev){prev.to=to;prev.reason=field==='end'?'manual_end':'manual_start';}
    else list.push({field,from,to,reason:field==='end'?'manual_end':'manual_start'});
  }
  async function defer(reason){
    if(closed)return;saving=true;controls();$('trim-status').textContent='正在保留原视频到待处理，随后继续下一项…';
    const reports=candidates.map((c,i)=>buildReport(c,i,c.enabled===false?'discarded':'deferred'));
    try{const id=await api.deferImport(reason,reports);if(!closed){release();finish({deferred:id,reason});}}
    catch(e){if(!closed){saving=false;automatic=false;$('trim-manual').hidden=true;controls();$('trim-status').textContent='保留失败，已暂停自动导入：'+e.message;}}
  }
  function currentView(r){
    if(r.view?.source==='manual')return r.view;
    if(!r.view&&metadata.angle_source!=='auto')return {angle:metadata.angle,source:'manual',reason:'已指定的拍摄机位。'};
    return detectView(scannedFrames,video.videoWidth/video.videoHeight,{start:r.start,end:Math.min(r.end,r.start+.5)});
  }
  function renderView(){const r=active>=0?candidates[active]:{start:+$('trim-start').value,end:+$('trim-end').value};const view=currentView(r);$('trim-angle').value=view.source==='auto'?'auto':view.angle;$('trim-view-result').textContent=`${view.source==='auto'?'自动识别':'手动标记'}：${angleName(view.angle)} · ${view.reason}`;}
  function bind(id,event,fn){$(id).addEventListener(event,async()=>{try{await fn();}catch(e){if(!closed)$('trim-status').textContent=e.message;}},{signal});}
  function range(){const start=+$('trim-start').value,end=+$('trim-end').value;if(![start,end].every(Number.isFinite)||start<0||end>source.duration+.05||end-start<.2||end-start>20.001)throw Error('请选取 0.2–20 秒的片段，起点须早于终点。');return {start,end:Math.min(end,source.duration)};}
  function controls(){
    const locked=scanning||saving;
    for(const id of ['trim-start','trim-end','trim-start-here','trim-end-here','trim-prev','trim-next','trim-speed','trim-preview','trim-candidates','trim-scrub','trim-add','trim-angle','trim-show-end','trim-finish-preview'])$(id).disabled=!ready||locked;
    $('trim-auto').disabled=!ready||locked||source.duration>180;
    let valid=true;try{const r=range();$('trim-length').textContent=`保留 ${clock(r.start)} – ${clock(r.end)} · ${(r.end-r.start).toFixed(2)} 秒`;}catch(e){valid=false;$('trim-length').textContent=e.message;}
    $('trim-save').disabled=!ready||locked||!valid;
    const included=candidates.filter(r=>r.enabled);const batchValid=included.length>0&&included.every(r=>r.start>=0&&r.end<=source.duration+.05&&r.end-r.start>=.2&&r.end-r.start<=20.001);
    $('trim-save-all').disabled=!ready||locked||!batchValid;$('trim-save-all').textContent='保存选中的 '+included.length+' 杆';
    $('trim-batch-list').querySelectorAll('input,button').forEach(el=>el.disabled=!ready||locked);$('trim-stop-scan').hidden=!scanning;video.controls=ready&&!locked;
  }
  function renderCandidates(){
    $('trim-candidate-wrap').hidden=!candidates.length;
    $('trim-candidates').replaceChildren(...candidates.map((r,i)=>new Option('第 '+(i+1)+' 段 · '+clock(r.start)+' – '+clock(r.end),String(i))));$('trim-candidates').value=String(active);
    $('trim-batch-list').replaceChildren(...candidates.map((r,i)=>{const row=document.createElement('div');row.className='trim-batch-row';const label=document.createElement('label');label.className='check';const check=document.createElement('input');check.type='checkbox';check.checked=r.enabled;check.dataset.include=String(i);check.setAttribute('aria-label','保存第 '+(i+1)+' 杆');label.append(check,'第 '+(i+1)+' 杆');const button=document.createElement('button');button.className='text-button';button.dataset.edit=String(i);button.setAttribute('aria-pressed',String(i===active));button.textContent=clock(r.start)+' – '+clock(r.end)+' · '+(r.endReason==='settled'?'收杆已稳定':r.endReason==='lowering'?'放松段估计，请检查':r.endReason==='review'?'终点待核对':'编辑 / 预览');row.append(label,button);return row;}));
  }
  function updateCandidate(){if(active>=0){const c=candidates[active];const newStart=+$('trim-start').value,newEnd=+$('trim-end').value;if(c.start!==newStart){c.start=newStart;trackCorrection(c,'start',newStart);}if(c.end!==newEnd){c.endReason='manual';c.end=newEnd;trackCorrection(c,'end',newEnd);}renderCandidates();}controls();renderView();}
  async function editCandidate(index){active=index;const r=candidates[index];video.pause();preview=false;setRange(r.start,r.end);renderCandidates();controls();renderView();await seek(video,r.start);}
  function setRange(start,end){$('trim-start').value=start.toFixed(2);$('trim-end').value=end.toFixed(2);controls();}
  function release(){closed=true;scanCancelled=true;worker?.terminate();clearInterval(poll);controller.abort();video.pause();video.removeAttribute('src');video.load();dialog.close();}
  async function cancel(all=false){if(closed)return;const token=source.token;release();try{if(token)await api.cancelImport(token);}catch{}finish(all?{cancelAll:true}:null);}
  function workerCall(type,extras={}){return new Promise((resolve,reject)=>{
    const id=++sequence,target=worker;const cleanup=()=>{clearTimeout(timer);target.removeEventListener('message',receive);target.removeEventListener('error',fail);signal.removeEventListener('abort',abort);};
    const receive=e=>{if(e.data.id!==id)return;cleanup();e.data.ok?resolve(e.data):reject(Error(e.data.error));};
    const fail=e=>{cleanup();reject(Error(e.message||'识别模型启动失败。'));};const abort=()=>{cleanup();reject(Error('已取消识别。'));};
    const timer=setTimeout(()=>{cleanup();reject(Error('自动识别超时，可手动选择片段。'));},60000);
    target.addEventListener('message',receive);target.addEventListener('error',fail);signal.addEventListener('abort',abort,{once:true});target.postMessage({id,type,...extras},extras.bitmap?[extras.bitmap]:[]);
  });}
  async function scan(){
    if(closed||scanning||saving||source.duration>180)return;
    scanning=true;scanCancelled=false;preview=false;video.pause();updateCandidate();$('trim-progress').hidden=false;$('trim-progress').value=0;$('trim-status').textContent=automatic?'正在自动扫描，找到完整片段后直接保存并继续下一项…':'正在本机寻找挥杆，完成后请核对起点与收杆是否完整…';
    const oldTime=video.currentTime,frames=[];let failure;
    try{
      worker=new Worker(new URL('./pose-worker.js',import.meta.url));await workerCall('init');
      const count=Math.ceil(source.duration*12);
      for(let i=0;i<count;i++){
        if(closed||scanCancelled)break;
        await seek(video,Math.min(i/12,source.duration-.03));if(closed||scanCancelled)break;
        const bitmap=await createImageBitmap(video),data=await workerCall('frame',{bitmap,t:i*1000/12+1});frames.push({t:video.currentTime,p:data.p,poseCount:data.poseCount});$('trim-progress').value=(i+1)/count*100;
        if(i%12===0)$('trim-status').textContent=`正在寻找挥杆 ${Math.round((i+1)/count*100)}% · ${automatic?'完成后自动剪辑、保存、继续下一项':'可随时停止，改为手动选择'}`;
      }
      if(closed)return;
      if(scanCancelled){$('trim-status').textContent='已停止自动识别，请手动选择起点和终点。';return;}
      scannedFrames=frames;scanAspect=video.videoWidth/video.videoHeight;candidates=detectSwingRanges(frames,source.duration,video.videoWidth/video.videoHeight).map(withPreroll);
      // Reviewing a source whose clear swings were saved automatically: leave
      // those unticked so they are not saved twice.
      for(const c of candidates)if(alreadySaved(c,metadata.autoSaved)){c.enabled=false;c.saved=true;}
      active=candidates.length?Math.max(0,candidates.findIndex(c=>c.enabled)):-1;renderCandidates();
      if(candidates.length){setRange(candidates[active].start,candidates[active].end);await seek(video,candidates[active].start);const done=candidates.filter(c=>c.saved).length;const uncertain=candidates.filter(c=>['review','lowering'].includes(c.endReason)).length;$('trim-status').textContent=`找到 ${candidates.length} 段可能的挥杆；起杆前尽量保留 1.5 媒体秒（慢动作不等于真实秒，原片过短无法补齐）；收杆稳定后保留约 0.25 秒。${uncertain?`${uncertain} 段终点依据不足或按放松动作估计，请回放收杆核对。`:''}${done?`其中 ${done} 段之前已自动保存，没有勾选；`:'已全部勾选，'}请逐段预览后保存。`;}
      else{await seek(video,oldTime);$('trim-status').textContent='没有找到可靠的挥杆候选。请拖动进度条，手动标记起点与终点。';}
    }catch(e){failure=e.message;if(!closed)$('trim-status').textContent=`${e.message} 仍可手动选择片段。`;}
    finally{worker?.terminate();worker=null;scanning=false;if(!closed){$('trim-progress').hidden=true;$('trim-scrub').value=String(video.currentTime);controls();renderView();}}
    if(!closed&&automatic){const plan=automaticImportPlan(candidates,source.duration);if(!failure&&plan.save)await save(true);else if(!failure&&plan.partial){for(const h of plan.hold)candidates[h.index].enabled=false;await save(true,plan);}else await defer(failure||plan.reason);}
  }
  $('trim-view-result').textContent='';$('trim-angle').value='auto';dialog.classList.remove('portrait-video');$('trim-queue').textContent=source.queue?.total>1?`第 ${source.queue.index} / ${source.queue.total} 个视频 · 已保存的片段会保留`:'';$('trim-cancel').textContent=source.queue?.total>1?'跳过这个视频':'取消导入';$('trim-stop-all').hidden=!(source.queue?.total>1);
  $('trim-captured-at').textContent=source.capturedAt?'拍摄时间：'+new Date(source.capturedAt).toLocaleString('zh-CN')+'（本机时区）':'拍摄时间未知 · 视频没有提供时间，保存后可补填';$('trim-name').textContent=source.name;$('trim-status').textContent='正在读取视频…';$('trim-candidate-wrap').hidden=true;$('trim-batch-list').replaceChildren();$('trim-progress').hidden=true;
  $('trim-start').max=$('trim-end').max=$('trim-scrub').max=String(source.duration);$('trim-scrub').value='0';$('trim-clock').textContent=`0:00.00 / ${clock(source.duration)}`;$('trim-speed').value='1';video.playbackRate=1;setRange(0,Math.min(20,source.duration));dialog.showModal();
  $('trim-manual').hidden=!automatic;bind('trim-manual','click',()=>{automatic=false;$('trim-manual').hidden=true;$('trim-status').textContent=scanning?'扫描完成后停在这里，供你手动确认。':'已切换手动确认。';});
  dialog.addEventListener('cancel',e=>{e.preventDefault();cancel(true);},{signal});bind('trim-cancel','click',()=>cancel());bind('trim-stop-all','click',()=>cancel(true));
  bind('trim-auto','click',scan);bind('trim-stop-scan','click',()=>{automatic=false;$('trim-manual').hidden=true;scanCancelled=true;$('trim-status').textContent='正在停止自动识别…';});
  bind('trim-angle','change',()=>{const angle=$('trim-angle').value;if(active<0){candidates.push({...range(),enabled:true});active=0;}candidates[active].view=angle==='auto'?{source:'auto'}:{angle,source:'manual',reason:'由你修正的机位。'};renderCandidates();renderView();controls();});
  bind('trim-candidates','change',()=>editCandidate(+$('trim-candidates').value));
  $('trim-batch-list').addEventListener('change',e=>{if(e.target.dataset.include!==undefined){candidates[+e.target.dataset.include].enabled=e.target.checked;controls();}},{signal});
  $('trim-batch-list').addEventListener('click',e=>{if(e.target.dataset.edit!==undefined)editCandidate(+e.target.dataset.edit).catch(err=>$('trim-status').textContent=err.message);},{signal});
  bind('trim-add','click',async()=>{const start=candidates.length?Math.min(+$('trim-end').value,Math.max(0,source.duration-1)):+$('trim-start').value;const end=candidates.length?Math.min(source.duration,start+5):+$('trim-end').value;candidates.push({start,end,enabled:true,manual:true});await editCandidate(candidates.length-1);$('trim-status').textContent='请调整这段的起止时间；列表中的其他片段会保留。';});
  for(const id of ['trim-start','trim-end'])bind(id,'input',()=>{preview=false;video.pause();updateCandidate();});
  bind('trim-start-here','click',()=>{video.pause();$('trim-start').value=video.currentTime.toFixed(2);updateCandidate();});bind('trim-end-here','click',()=>{video.pause();$('trim-end').value=video.currentTime.toFixed(2);updateCandidate();});
  bind('trim-prev','click',async()=>{preview=false;video.pause();await seek(video,Math.max(0,video.currentTime-1/30));});bind('trim-next','click',async()=>{preview=false;video.pause();await seek(video,Math.min(source.duration-.02,video.currentTime+1/30));});
  bind('trim-speed','change',()=>video.playbackRate=+$('trim-speed').value);
  bind('trim-scrub','input',()=>{preview=false;video.pause();video.currentTime=+$('trim-scrub').value;});
  bind('trim-show-end','click',async()=>{const r=range();preview=false;video.pause();await seek(video,Math.max(r.start,r.end-.04));});
  bind('trim-finish-preview','click',async()=>{const r=range();await seek(video,Math.max(r.start,r.end-1.5));preview=true;await video.play();});
  bind('trim-preview','click',async()=>{const r=range();await seek(video,r.start);preview=true;await video.play();});
  video.addEventListener('timeupdate',()=>{$('trim-clock').textContent=`${clock(video.currentTime)} / ${clock(source.duration)}`;if(!scanning)$('trim-scrub').value=String(video.currentTime);if(preview&&video.currentTime>=+$('trim-end').value){video.pause();preview=false;}},{signal});
  async function save(batch,partial=null){
    const chosen=batch?candidates.filter(c=>c.enabled).map(c=>({candidate:c})):[{candidate:active>=0?candidates[active]:null}];
    const ranges=chosen.map(({candidate})=>{
      const bounds=batch?{start:candidate.start,end:candidate.end}:range();
      return {start:bounds.start,end:bounds.end,view:currentView(candidate||bounds)};
    });
    const reports=chosen.map(({candidate},i)=>{
      const report=buildReport(candidate,i,'saved');
      report.finalStart=ranges[i].start;report.finalEnd=ranges[i].end;
      if(!candidate){report.detectedStart=ranges[i].start;report.detectedEnd=ranges[i].end;}
      return report;
    });
    saving=true;preview=false;video.pause();controls();$('trim-progress').hidden=false;$('trim-progress').value=0;$('trim-status').textContent='正在处理 '+ranges.length+' 段挥杆，完成后保存到 processed 文件夹…';
    poll=setInterval(()=>api.importProgress(source.token).then(n=>{if(!closed)$('trim-progress').value=n;}).catch(()=>{}),500);
    try{const ids=partial?await api.commitImportPartial(source.token,ranges,reports,partial.reason,partial.hold.map(h=>buildReport(candidates[h.index],h.index,'deferred'))):await api.commitImportBatch(source.token,ranges,reports);if(closed)return;release();finish(ids);}
    catch(e){if(!closed){$('trim-status').textContent=e.message;saving=false;clearInterval(poll);$('trim-progress').hidden=true;controls();if(automatic)await defer('自动剪辑失败：'+e.message);}}
  }
  bind('trim-save','click',()=>save(false));bind('trim-save-all','click',()=>save(true));
  if(source.error){$('trim-status').textContent=source.error+' 可跳过这个视频，继续处理下一项。';if(automatic)await defer(source.error);return result;}
  // Too long to scan automatically: keep it for manual work without first
  // spending minutes converting it.
  if(automatic&&source.duration>180){await defer('视频超过 3 分钟，请手动选取片段。');return result;}
  const load=copy=>new Promise((resolve,reject)=>{
      const cleanup=()=>{clearTimeout(timer);video.removeEventListener('loadeddata',done);video.removeEventListener('error',fail);signal.removeEventListener('abort',abort);};
      // An unsupported picture track can still load as sound only.
      const done=()=>{if(!video.videoWidth)return fail();cleanup();resolve();},fail=()=>{cleanup();reject(Error('无法预览这个格式，请先转换为 H.264 MP4。'));},abort=()=>{cleanup();reject(Error('已取消。'));};
      const timer=setTimeout(fail,15000);video.addEventListener('loadeddata',done,{once:true});video.addEventListener('error',fail,{once:true});signal.addEventListener('abort',abort,{once:true});
      video.src=`studio://app/import/${source.token}${copy?'?preview':''}`;video.load();
    });
  try{
    try{await load(false);}
    catch(e){
      if(closed)throw e;
      $('trim-status').textContent='这个视频的格式不能直接播放（常见于 iPhone 的 HEVC），正在本机转换预览，原视频不变…';$('trim-progress').hidden=false;$('trim-progress').value=0;
      const convert=setInterval(()=>api.importProgress(source.token).then(n=>{if(!closed)$('trim-progress').value=n;}).catch(()=>{}),500);
      try{await api.preparePreview(source.token);}finally{clearInterval(convert);if(!closed)$('trim-progress').hidden=true;}
      if(closed)return result;
      await load(true);
    }
    if(!closed){dialog.classList.toggle('portrait-video',video.videoHeight>video.videoWidth);ready=true;controls();if(source.duration<=180)void scan();else $('trim-status').textContent='视频超过 3 分钟，请手动选取挥杆片段（最多 20 秒）。';}
  }catch(e){if(!closed){$('trim-status').textContent=e.message;if(automatic)await defer(e.message);}}
  return result;
}
