import { receivePhone } from './phone-import.mjs';
import { trimImport } from './trim-import.mjs';
import { ANALYSIS_VERSION, MODEL, metrics, suggestMarkers, nearest, progressSummary, SETTLED_CONFIG, captureTimingFromChoice, findWaistKeyframe, normalizeCaptureTiming } from './analysis.mjs';
import { swingInsights } from './insights.mjs';
import { hoganChecks, studySources } from './hogan-rules.mjs';
import { carryStats } from './shot-outcomes.mjs';
import { recognizeMonitorImage, MonitorOcrUnavailableError } from './monitor-ocr.mjs';
import { STAGE1_CONFIG, FOCUS_STAGE_VERSION, deriveVerdict, latestAttempts } from './focus-stage.mjs';
import { OBSERVATION_STAGES, STAGE_MEASURERS, summarizeObservations } from './stage-observations.mjs';
import { detectView, angleName } from './view-detection.mjs';
const $=id=>document.getElementById(id), api=window.studio;
const sourceSetting=document.createElement('label');sourceSetting.className='check auto-import-setting';sourceSetting.innerHTML='<input id="retain-original" type="checkbox">导入时保留原片';
$('auto-import').closest('label').after(sourceSetting);
const sourceHelp=document.createElement('p');sourceHelp.className='caption';sourceHelp.textContent='默认关闭。开启后保留完整原片；删除挥杆片段不会删除原片。';sourceSetting.after(sourceHelp);
const sourceFolderButton=document.createElement('button');sourceFolderButton.className='text-button';sourceFolderButton.textContent='打开原片文件夹';sourceFolderButton.onclick=()=>api.sourcesFolder();sourceHelp.after(sourceFolderButton);
const sourcePanel=document.createElement('div');sourcePanel.className='caption';sourcePanel.innerHTML='<p id="source-info"></p><button id="open-source" class="secondary" hidden>打开完整原片</button> <button id="rescan-source" class="secondary" hidden>重新扫描原片 / 对比检测</button>';$('export-video').closest('.toolbar').after(sourcePanel);
const referenceButton=document.createElement('button');referenceButton.id='reference';referenceButton.className='secondary';referenceButton.textContent='☆ 设为参考挥杆';$('export-video').before(referenceButton);
$('filter-status').add(new Option('参考挥杆','reference'));
document.querySelector('footer span').textContent='视频保存在本机资料库，不经本应用上传。';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stamp=d=>new Date(d).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const shotStamp=v=>v.captured_at?'拍摄 '+stamp(v.captured_at):'拍摄时间未知';
const localInput=d=>{if(!d)return '';const t=new Date(d);return new Date(t.getTime()-t.getTimezoneOffset()*60000).toISOString().slice(0,16);};
const media=id=>`studio://app/media/${encodeURIComponent(id)}`;
const fmt=(n,d=1)=>n==null||!Number.isFinite(n)?'—':n.toFixed(d);
const signed=n=>Number.isFinite(n)&&n>=.05?'+'+fmt(n):fmt(n);
let user, profiles=[], switching=false, videos=[], outcomes=new Map(), pendingVideos=[], selected, page='capture', busy=false, worker, cancelled=false, toastTimer, comparePair;
let stageState=null, stageSession=null, stageAttempts=[], stageKeyframe=null;
function toast(message,error=false){$('toast').textContent=message;$('toast').classList.toggle('error',error);$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,6000);}
function on(id,event,fn){$(id).addEventListener(event,async e=>{try{await fn(e);}catch(err){console.error(err);toast(err.message,true);}});}
function available(){if(busy||switching)throw Error('请先结束当前导入或分析。');}
function pausePlayers(){['player','compare-a','compare-b'].forEach(id=>$(id).pause());}
function showPage(next){available();pausePlayers();page=next;document.querySelectorAll('.page').forEach(el=>el.hidden=el.id!==`page-${next}`);document.querySelectorAll('[data-page]').forEach(el=>el.classList.toggle('active',el.dataset.page===next||(next==='analysis'||next==='compare')&&el.dataset.page==='library'));const titles={capture:['YOUR NEXT SWING','手机拍下，电脑看清。'],library:['YOUR SWING LIBRARY','每一次练习，都有迹可循。'],analysis:['SWING ANALYSIS',selected?.title||'动作分析'],compare:['SIDE BY SIDE','选择视频，并排看动作。'],progress:['YOUR JOURNEY','先看见变化，再判断进步。']};$('page-kicker').textContent=titles[next][0];$('page-title').textContent=titles[next][1];if(next==='capture')renderHome();if(next==='library')renderLibrary();if(next==='progress')renderProgressGroups();}
async function refresh(){[videos,pendingVideos]=await Promise.all([api.videos(),api.pendingImports()]);outcomes=new Map((await api.outcomes()).map(o=>[o.video_id,o]));$('video-count').textContent=videos.length;if(selected)selected=videos.find(v=>v.id===selected.id);renderPending();}
function renderPending(){
  $('pending-imports').hidden=!pendingVideos.length;
  $('pending-count').textContent=`待处理 · ${pendingVideos.length} 个视频`;
  $('pending-list').innerHTML=pendingVideos.map(v=>`<div class="pending-row"><div><strong>${esc(v.name)}</strong><p class="caption">${esc(v.reason)}</p></div><button class="secondary" data-review-import="${esc(v.id)}">手动剪辑</button><button class="text-button" data-discard-import="${esc(v.id)}">移除</button></div>`).join('');
}
on('pending-list','click',async e=>{const drop=e.target.closest('[data-discard-import]');if(drop){available();if(await api.discardPending(drop.dataset.discardImport)){await refresh();toast('已从待处理移除。');}return;}const b=e.target.closest('[data-review-import]');if(b)return importVideo(false,b.dataset.reviewImport);});
async function enter(u){user=u;$('username').textContent=u.name;$('avatar').textContent=u.name[0];$('userhand').textContent='个人练习记录';$('user-select').value=u.id;$('retain-original').checked=await api.retainOriginal();await refresh();showPage('capture');$('startup-status').hidden=true;$('app').hidden=false;}
function clearProfileView(){pausePlayers();selected=null;comparePair=null;videos=[];outcomes=new Map();observationRecords={};stageState=null;stageSession=null;stageAttempts=[];stageKeyframe=null;$('library-grid').replaceChildren();$('progress-content').replaceChildren();$('notes').value='';$('capture-title').value='';for(const id of ['player','compare-a','compare-b']){$(id).removeAttribute('src');$(id).load();}}
on('user-select','change',async()=>{
  const id=$('user-select').value;
  try{available();}catch(e){$('user-select').value=user.id;throw e;}
  if(id===user.id)return;
  const nextPage=['library','progress'].includes(page)?page:'capture';
  switching=true;$('user-select').disabled=true;
  try{const next=await api.selectProfile(id);clearProfileView();switching=false;await enter(next);showPage(nextPage);toast('已切换到'+next.name+'的练习记录。');}
  catch(e){$('user-select').value=user.id;throw e;}
  finally{switching=false;$('user-select').disabled=false;}
});
on('open-folder','click',()=>api.dataFolder());on('open-processed','click',()=>api.processedFolder());
on('open-backups','click',()=>api.backupsFolder());
async function renderBackup(){const info=await api.backupInfo(),when=/^studio-(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)/.exec(info.latest||'');$('backup-info').textContent=(info.state==='failed'?'今天的备份没有成功。':info.state==='damaged'?'资料库可能已损坏，今天没有备份。':'')+(when?`最近备份：${+when[2]} 月 ${+when[3]} 日 ${when[4]}:${when[5]}`:'还没有备份，下次启动时会自动备份。');}
void renderBackup().catch(()=>{});
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>{try{showPage(b.dataset.page);}catch(e){toast(e.message,true);}}));
function metadata(){const auto=$('angle').value==='auto';return {title:$('capture-title').value.trim()||`${$('club').value} · 挥杆练习`,angle:auto?'unknown':$('angle').value,angle_source:auto?'auto':'manual',club:$('club').value,setup:$('setup').value.trim()||'默认机位'};}
async function importVideo(fromPhone=false,reviewId=null,sourceVideoId=null){
  available();pausePlayers();busy=true;$('user-select').disabled=true;
  const saved=[];let skipped=0,deferred=0,stopped=false,failure;
  try{
    let meta=metadata();const automatic=!reviewId&&!sourceVideoId&&$('auto-import').checked;let source=sourceVideoId?await api.rescanSource(sourceVideoId):reviewId?await api.reviewImport(reviewId):fromPhone?await receivePhone(meta):await api.importVideo(meta);if((reviewId||sourceVideoId)&&source?.metadata)meta=source.metadata;
    while(source){
      const result=await trimImport(meta,source,{automatic});
      if(result?.cancelAll){stopped=true;break;}
      if(result?.length)saved.push(...result);else if(result?.deferred){saved.push(...(result.saved||[]));deferred++;}else skipped++;
      source=await api.nextImport();
    }
  }catch(e){failure=e;}
  finally{try{await api.endImportQueue();}catch(e){failure||=e;}busy=false;$('user-select').disabled=false;}
  await refresh();
  if(saved.length||deferred){showPage('library');toast('已保存 '+saved.length+' 段挥杆到 processed'+(deferred?' · '+deferred+' 个视频留待处理':'')+(skipped?' · 跳过 '+skipped+' 个视频':'')+(stopped?' · 已结束剩余导入':'')+'。');if(saved.length===1&&!deferred&&!stopped&&!skipped&&!failure&&!$('auto-import').checked)await openVideo(saved[0]);}
  else if(stopped)toast('已结束导入，原文件不变。');
  if(failure)throw failure;
}
on('import','click',()=>importVideo());on('library-import','click',()=>importVideo());on('phone-import','click',()=>importVideo(true));on('library-phone','click',()=>importVideo(true));
on('retain-original','change',async()=>{try{available();await api.setRetainOriginal($('retain-original').checked);}catch(e){$('retain-original').checked=await api.retainOriginal();throw e;}});
on('open-source','click',()=>{available();return api.openSource(selected.id);});
on('rescan-source','click',()=>importVideo(false,null,selected.id));
async function renderSource(id){
  $('open-source').hidden=$('rescan-source').hidden=true;$('source-info').textContent='正在读取原片信息…';
  try{const source=await api.sourceInfo(id);if(selected?.id!==id)return;
    $('source-info').textContent=source?`完整原片：${source.name} · ${(source.bytes/1024/1024).toFixed(1)} MB · 删除剪辑仍保留原片。`:'本条记录没有保留完整原片。需要重新导入外部原文件并开启“导入时保留原片”。';
    $('open-source').hidden=$('rescan-source').hidden=!source;
  }catch(e){if(selected?.id===id)$('source-info').textContent=e.message;}
}
function renderLibrary(){const list=videos.filter(v=>(!$('filter-angle').value||v.angle===$('filter-angle').value)&&(!$('filter-status').value||($('filter-status').value==='reference'?v.is_reference:$('filter-status').value==='analyzed'?!!v.analysis:!v.analysis))).sort((a,b)=>b.is_reference-a.is_reference);$('library-grid').innerHTML=list.length?list.map(v=>`<button class="video-card" data-video="${esc(v.id)}"><div class="thumb">${v.thumbnail?`<img src="studio://app/thumbnail/${encodeURIComponent(v.id)}" loading="lazy" alt="${esc(v.title)}">`:`<video src="${media(v.id)}#t=0.1" muted preload="metadata"></video>`}<span class="badge">${angleName(v.angle)}</span></div><div class="card-info"><h3>${v.is_reference?'★ ':''}${esc(v.title)}</h3><p>${esc(v.club)} · ${esc(v.setup)}</p><div class="card-bottom"><span>${shotStamp(v)}</span><span>${v.is_reference?'参考挥杆':v.analysis?.markers?.confirmed?'已确认分析':v.analysis?'待确认关键时刻':'待分析'} ↗</span></div></div></button>`).join(''):'<div class="empty"><h2>把第一段挥杆留在这里</h2><p>导入手机或电脑中的视频，开始建立你的动作档案。</p></div>';$('library-grid').querySelectorAll('[data-video]').forEach(b=>b.onclick=()=>openVideo(b.dataset.video).catch(e=>toast(e.message,true)));}
on('filter-angle','change',renderLibrary);on('filter-status','change',renderLibrary);on('back-library','click',()=>showPage('library'));
function loadVideo(el,url){return new Promise((resolve,reject)=>{const done=()=>{cleanup();resolve();},fail=()=>{cleanup();reject(Error('无法解码这个视频。请检查文件，或使用 H.264 MP4 / WebM 格式重新导入。'));};const timer=setTimeout(fail,15000);const cleanup=()=>{clearTimeout(timer);el.removeEventListener('loadeddata',done);el.removeEventListener('error',fail);};el.addEventListener('loadeddata',done);el.addEventListener('error',fail);el.src=url;el.load();});}
async function openVideo(id){available();selected=videos.find(v=>v.id===id);if(!selected)throw Error('找不到视频。');void renderSource(id);showPage('analysis');$('notes').value=selected.notes||'';renderAnalysis();renderStage();renderObservations();try{await loadVideo($('player'),media(id));$('clip-start').value=selected.analysis?.clip.start??0;const duration=selected.duration||$('player').duration;if(!Number.isFinite(duration)){$('player').currentTime=1e6;await new Promise(r=>$('player').addEventListener('seeked',r,{once:true}));$('player').currentTime=0;}$('clip-end').value=selected.analysis?.clip.end??Math.min(10,selected.duration||$('player').duration).toFixed(2);$('player').playbackRate=+$('speed').value;}catch(e){$('analysis-status').textContent=e.message;toast(e.message,true);}}
function metricHTML(title,value,unit,note){return `<div class="metric"><label>${title}</label><strong>${value}<span class="caption"> ${unit}</span></strong><small>${note}</small></div>`;}
const FREEZE_REASON_TEXT={NO_SETTLED_WINDOW:'起杆前没有找到持续静止段。',CLIP_STARTS_DURING_SETTLE:'片段开始时已经站定，站定起点被截断。',INSUFFICIENT_PREROLL:'起杆前持续静止的时间太短。',POSE_GAP:'静止段中有较长的姿态缺失。',TIMEBASE_UNKNOWN:'时间基线未确认，无法换算真实时长。',MARKERS_UNCONFIRMED:'确认关键时刻后才计算。',ORDER_INVALID:'站定点不早于起杆时刻。'};
function freezeNote(a,m){if(m?.freezeDuration!=null)return '从站定完成到起杆离位的真实时长；只记录时长，不判断长短。';return FREEZE_REASON_TEXT[m?.freezeReason]||'暂时无法测量冻结时长。';}
function renderAnalysis(){const a=selected.analysis;$('captured-at').value=localInput(selected.captured_at);$('capture-time-info').textContent=`${shotStamp(selected)} · ${selected.captured_source==='embedded'?'读取视频元数据':selected.captured_source==='manual'?'手动补填':'视频未提供时间'} · 导入 ${stamp(selected.created)}（本机时区）`;$('analysis-angle').value=selected.angle_source==='auto'?'auto':selected.angle;$('view-result').textContent=`${selected.angle_source==='auto'?'自动识别':'手动标记'}：${angleName(selected.angle)}${selected.angle_note?' · '+selected.angle_note:''}`;$('analysis-meta').textContent=`${selected.club} · ${angleName(selected.angle)} · ${selected.setup}`;$('analysis-status').textContent=a?`已抽样 ${a.frames.length} 帧 · ${Math.round((a.metrics?.coverage||0)*100)}% 帧中主要身体点可见。${a.markers?.confirmed?'关键时刻已确认。':'请核对关键时刻。'}`:'分析在本机运行，原视频不会上传。';$('markers-box').hidden=!a;
  $('reference').textContent=selected.is_reference?'★ 取消参考标记':'☆ 设为参考挥杆';
  const report=swingInsights(selected,videos),m=report.metrics||a?.metrics;
  const book=hoganChecks(selected),labels={observed:'可见相关特征',review:'值得复核',unavailable:'无法判断',preview:'候选预览'};
  $('hogan-summary').textContent=book.summary;
  $('hogan-lead-side').value=a?.hoganLeadSide||'unknown';$('hogan-lead-side').disabled=!a;
  $('hogan-cards').innerHTML=book.cards.map(c=>`<article class="hogan-card" data-rule="${c.id}" data-status="${c.status}"><div class="section-heading"><h3>${esc(c.title)}</h3><span class="rule-status">${labels[c.status]}</span></div><p class="caption">${esc(c.chapter)} · ${esc(c.principle)}</p><p>${esc(c.observation)}</p><div class="insight-moments">${c.moments.map(t=>`<button class="secondary" data-seek="${t.time}">${esc(t.label)} · ${t.time.toFixed(2)} s ↗</button>`).join('')}</div><p class="insight-advice"><strong>建议</strong>${esc(c.advice)}</p><details><summary>依据与判断范围</summary><p class="caption">${esc(c.method||'此项保留人工复看，未给出自动合格结论。')}</p><button class="text-button" data-study-source="${c.source}">${esc(studySources.find(s=>s.id===c.source).label)} ↗</button></details></article>`).join('');
  $('insight-title').textContent=report.title;$('insight-summary').textContent=report.summary;
  $('insight-state').textContent=report.state==='preview'?'自动估算 · 待核对':report.state==='confirmed'?'关键时刻已确认':'本地动作解读';
  $('insights').innerHTML=report.cards.map(c=>`<article class="insight-card" data-insight="${esc(c.id)}"><h3>${esc(c.title)}</h3><p class="insight-observation">${esc(c.observation)}</p><p class="caption">${esc(c.meaning)}</p><div class="insight-moments">${c.moments.map(t=>`<button class="secondary" data-seek="${t.time}">${esc(t.label)} · ${t.time.toFixed(2)} s ↗</button>`).join('')}</div><p class="insight-advice"><strong>下一步</strong>${esc(c.advice)}</p></article>`).join('');
  $('metrics').innerHTML=metricHTML('上下杆时长比',fmt(m?.tempo,2),' : 1',a?.markers?.confirmed?'基于已确认时刻；数值大小没有统一优劣。':'基于候选时刻估算；尚未计入历史。')+metricHTML('最大头部位移',fmt(m?.headTravel),'% 躯干长度','从起杆到击球附近，鼻部相对起始位置的二维位移。')+metricHTML('躯干投影角变化',fmt(m?.torsoChange),'°','肩髋中点连线相对竖直方向的二维角度变化。')+metricHTML('顶点时身体升高',signed(m?.bodyRiseTop),'% 躯干长度','肩髋中心相对起杆时的上下变化；正数是升高，负数是下沉。')+metricHTML('击球附近身体升高',signed(m?.bodyRiseImpact),'% 躯干长度','同一测量在击球附近的数值。')+metricHTML('冻结时长',m?.freezeDuration!=null?fmt(m.freezeDuration,1):'不可测','秒',freezeNote(a,m));
  for(const k of ['address','top','impact','settledAt'])$(`marker-${k}`).textContent=a?.markers?.[k]!=null?`${a.markers[k].toFixed(2)} s`:'未设置';
  if($('timing-choice'))$('timing-choice').value=a?.captureTiming?.choice||'unknown';
  $('confirm-markers').textContent=a?.markers?.confirmed?'重新确认并计算':'确认三个时刻并计算指标';
  const previousComparison=$('compare-select').value;
  const candidates=videos.filter(v=>v.id!==selected.id).sort((a,b)=>b.is_reference-a.is_reference);
  $('compare-select').innerHTML=candidates.length?candidates.map(v=>`<option value="${esc(v.id)}">${v.is_reference?'★ 参考 · ':''}${shotStamp(v)} · ${esc(v.title)} · ${esc(v.club)} · ${angleName(v.angle)}</option>`).join(''):'<option value="">当前档案还没有其他视频，请先导入</option>';$('open-compare').disabled=!candidates.length;
  if(candidates.some(v=>v.id===previousComparison))$('compare-select').value=previousComparison;
  renderOutcome();
}
function renderOutcome(){if(!selected)return;const o=outcomes.get(selected.id);$('outcome-direction').value=o?.direction||'unknown';$('outcome-contact').value=o?.contact||'unknown';$('outcome-carry').value=o?.carry_yards??'';$('outcome-source').value=o?.carry_source||'';
  const stats=carryStats(videos.map(v=>({...v,outcome:outcomes.get(v.id)||null})),selected.club);
  $('outcome-stats').textContent=stats.enough?`${esc(selected.club)} 实测 carry 下限（最近 ${stats.count} 条实测的 25 分位）：${fmt(stats.floor,0)} 码${stats.excludedVisual?` · 另有 ${stats.excludedVisual} 条目测估计未计入`:''}`:`${esc(selected.club)} 实测样本不足：目前 ${stats.count} 条实测 carry，满 5 条才显示 carry 下限${stats.excludedVisual?` · 目测估计 ${stats.excludedVisual} 条只存档，不计入`:''}。`;}
on('save-outcome','click',async()=>{available();const raw=$('outcome-carry').value.trim();const outcome={direction:$('outcome-direction').value,contact:$('outcome-contact').value,carry_yards:raw===''?null:+raw,carry_source:$('outcome-source').value||null};const saved=await api.saveOutcome(selected.id,outcome);outcomes.set(selected.id,saved);renderOutcome();toast('击球结果已保存。');});
on('clear-outcome','click',async()=>{available();await api.deleteOutcome(selected.id);outcomes.delete(selected.id);renderOutcome();toast('击球结果已清除，视频和分析保留。');});
// --- Launch-monitor screenshot OCR (Segment 4) ----------------------------
// Recognition runs locally (tesseract.js from vendor/ocr) and only PREFILLS
// the form: carry is rounded into the carry input and the source select is
// set to launch_monitor. Nothing is saved until the user clicks 保存击球结果，
// which goes through the same api.saveOutcome path as manual entry. Any
// failure or low-confidence parse leaves the form untouched.
on('outcome-ocr-file','change',async e=>{const file=e.target.files?.[0];e.target.value='';if(!file||!selected)return;const st=$('outcome-ocr-status');st.textContent='正在本机识别截图…';
  try{const r=await recognizeMonitorImage(file);const c=r.fields.carryYards;
    if(r.ok&&c){const rounded=Math.round(c.value);$('outcome-carry').value=rounded;$('outcome-source').value='launch_monitor';
      const extra=[r.fields.ballSpeedMph?`球速 ${fmt(r.fields.ballSpeedMph.value,1)} mph`:'',r.fields.totalYards?`总距离 ${fmt(r.fields.totalYards.value,0)} 码`:''].filter(Boolean).join(' · ');
      st.textContent=`识别到 carry ${fmt(c.value,1)} 码，已预填为 ${rounded} 码，来源记为实测 · 发射监测${extra?`（同时识别到 ${extra}，仅供核对，不入档）`:''}。请核对后点“保存击球结果”。`;}
    else if(r.rejected.some(x=>x.unit==='metres')){st.textContent='截图中的距离单位是米（metres），未自动填入，避免误按码保存。请手工换算后录入。';}
    else{st.textContent='没有可靠地识别出 carry，未改动任何输入。请核对截图是否清晰完整，或直接手工录入。';}
  }catch(err){st.textContent=err instanceof MonitorOcrUnavailableError?`${err.message}`:`识别失败：${err.message}。未改动任何输入，请手工录入。`;}});
// --- Focus stage: Stage 1 waist-height takeaway check (Task 4) -------------
// Verdicts are derived ONLY by focus-stage.mjs from preconditions + the
// user's two-step manual confirmation, and attempts are append-only records
// in the store. This panel states verdicts and progress; it does not
// diagnose, and it can never re-lock a cleared stage.
const STAGE_REASON_TEXT={OK:'两项确认都满足。',CLUBHEAD_INSIDE:'杆头在手内侧。',CLUBFACE_SKY:'杆面朝天。',CHECK_NOT_PERFORMED:'腰高没有做停顿检查，这杆不计通过也不计失败。',KEYFRAME_UNCLEAR:'关键帧看不清。',WRONG_ANGLE:'这一杆不是后方沿目标线（dtl）机位，Stage 1 只评价 dtl。',FPS_OR_TIMEBASE_INSUFFICIENT:'时间基线不足以看清腰高帧（需确认普通速度或慢动作倍率，且源帧率不低于 30）。',MARKERS_UNCONFIRMED:'关键时刻尚未确认，先确认起杆、顶点、击球三个时刻。'};
const radioValue=name=>document.querySelector(`input[name="${name}"]:checked`)?.value||null;
function setRadio(name,value){document.querySelectorAll(`input[name="${name}"]`).forEach(r=>r.checked=r.value===value);}
function stagePreconditions(){const a=selected?.analysis;return {angle:selected?.angle,markersConfirmed:!!a?.markers?.confirmed,timingQuality:normalizeCaptureTiming(a?.captureTiming)?.timingQuality??null,sourceFps:selected?.source_fps??normalizeCaptureTiming(a?.captureTiming)?.sourceFps??null};}
function stageFormInput(){return {checkPerformed:radioValue('stage-check'),positionResult:radioValue('stage-position')};}
function stageVerdictNow(){return deriveVerdict({...stagePreconditions(),...stageFormInput()});}
function currentStageAttempt(){if(!stageSession||!selected)return null;return latestAttempts(stageAttempts).find(a=>a.video_id===selected.id)||null;}
function updateStagePreview(){if(!$('stage-confirm')||$('stage-confirm').hidden)return;const d=stageVerdictNow();$('stage-verdict-preview').textContent=`按当前前置条件与你的确认，这杆将记为 ${d.verdict} · ${STAGE_REASON_TEXT[d.reason]||d.reason}`;}
async function renderStage(){
  if(!selected||!$('stage-panel'))return;
  try{
    stageState=await api.focusState(STAGE1_CONFIG.id);
    stageSession=await api.focusOpenSession();
    stageAttempts=stageSession?await api.focusAttempts(stageSession.id):[];
  }catch(e){console.error(e);$('stage-progress').textContent='阶段进度读取失败：'+e.message;return;}
  const s=stageState;
  $('stage-progress').textContent=s.status==='cleared'
    ?`Stage 1 已通关。${s.regression_flag?'通关后出现过未通过的练习，已记录为退步标记；阶段不会重新上锁。':''}`
    :`Stage 1 进行中 · 已连续通过 ${s.consecutive_passed_sessions} / ${STAGE1_CONFIG.sessionsToClear} 个练习（每个练习记满 ${STAGE1_CONFIG.sessionAttempts} 杆、至少 ${STAGE1_CONFIG.sessionPassCount} 杆 PASS 算通过）。`;
  const counted=latestAttempts(stageAttempts).length;
  $('stage-session-info').textContent=stageSession?`本次练习进行中（开始于 ${stamp(stageSession.started_at)}）· 已记 ${counted} 杆。`:'还没有开始本次练习。先点“开始一次练习”，再把要练的杆逐杆记入。';
  $('stage-create-session').disabled=!!stageSession;
  $('stage-close-session').disabled=!stageSession;
  $('stage-confirm').hidden=!stageSession;
  if(!stageSession)return;
  const a=selected.analysis;
  stageKeyframe=a?findWaistKeyframe(a.frames,a.markers,a.aspect):null;
  $('stage-keyframe-info').textContent=!a?'这杆还没有分析，先完成动作分析并确认关键时刻。'
    :stageKeyframe?.keyframeTime!=null?`腰高关键帧约在 ${stageKeyframe.keyframeTime.toFixed(2)} s（按前导腕到达髋部高度定位，仅供你确认杆头与杆面）。`
    :`没有定位到腰高关键帧（${stageKeyframe?.reason||'关键点不足'}），这一杆只能记为看不清。`;
  $('stage-seek-keyframe').disabled=stageKeyframe?.keyframeTime==null;
  $('stage-keyframe-canvas').hidden=true;
  const existing=currentStageAttempt();
  if(existing){setRadio('stage-check',existing.check_performed);setRadio('stage-position',existing.position_result);$('stage-attempt-info').textContent=`这一杆在本次练习中已记为 ${existing.verdict} · ${STAGE_REASON_TEXT[existing.reason_code]||existing.reason_code}。再次保存会新增一条纠正记录，旧记录保留。`;}
  else{$('stage-attempt-info').textContent='这一杆还没记入本次练习。';}
  updateStagePreview();
}
document.querySelectorAll('input[name="stage-check"],input[name="stage-position"]').forEach(r=>r.addEventListener('change',updateStagePreview));
on('stage-create-session','click',async()=>{available();stageSession=await api.focusCreateSession();await renderStage();toast('本次练习已开始，把要练的杆逐杆记入。');});
on('stage-close-session','click',async()=>{available();if(!stageSession)return;const result=await api.focusCloseSession(stageSession.id);stageSession=null;stageAttempts=[];await renderStage();toast(result.evaluation.status==='passed'?`本次练习通过（${result.evaluation.passes}/${result.evaluation.counted} 杆 PASS）。`:`本次练习未通过（${result.evaluation.passes}/${result.evaluation.counted} 杆 PASS）。`);});
on('stage-seek-keyframe','click',async()=>{available();if(stageKeyframe?.keyframeTime==null)return;const video=$('player');video.pause();await seek(video,stageKeyframe.keyframeTime);const canvas=$('stage-keyframe-canvas');if(video.videoWidth){canvas.width=video.videoWidth;canvas.height=video.videoHeight;canvas.getContext('2d').drawImage(video,0,0);canvas.hidden=false;}});
on('stage-save-attempt','click',async()=>{
  available();if(!stageSession)throw Error('先开始一次练习。');
  const d=stageVerdictNow(),existing=currentStageAttempt();
  const saved=await api.focusAddAttempt({sessionId:stageSession.id,videoId:selected.id,stageId:STAGE1_CONFIG.id,ruleVersion:FOCUS_STAGE_VERSION,verdict:d.verdict,reasonCode:d.reason,keyframeTime:stageKeyframe?.keyframeTime??null,keyframeMethod:stageKeyframe?.method??null,checkPerformed:radioValue('stage-check'),positionResult:radioValue('stage-position'),source:'manual_confirm',supersedesAttemptId:existing?.id});
  stageAttempts=await api.focusAttempts(stageSession.id);
  await renderStage();
  toast(`已记入本次练习：${saved.verdict}。`);
});
// --- Observation stages: Stage 2-4 (segment 2) -----------------------------
// Observation mode only. These stages record measured values and show their
// distribution; they never produce a verdict, never touch the Stage 1 focus
// state, and every number is labelled 观察期·待校准 — the candidate
// thresholds in the stage configs are calibration candidates, never shown
// as pass lines.
const OBS_MEASURE_LABELS={handsToHeadDistance:'手与头部最近距离',trailKneeAngle:'顶点后侧膝角',handPathDelta:'下杆手轨迹代理差值（正＝下杆时手更远离身体）',upCrossBodyDistance:'上杆腰高时手离身体',downCrossBodyDistance:'下杆腰高时手离身体',centreDrift:'收杆身体中心最大漂移',centrePath:'收杆身体中心移动路程'};
const OBS_REASON_TEXT={NO_MARKERS:'关键时刻未设置完整。',MARKERS_UNCONFIRMED:'关键时刻尚未确认，先确认起杆、顶点、击球三个时刻。',WRONG_ANGLE:'这个机位不适合这一项观察。',ANGLE_LIMITED:'这个机位下该项不可测。',INSUFFICIENT_KEYPOINTS:'关键点可见帧不足。',INSUFFICIENT_FRAMES:'片段在击球后太短，看不到收杆。',POSE_GAP:'观察窗口内有较长的姿态缺失。',CROSSING_NOT_FOUND:'没有找到腰高穿越时刻。'};
let observationRecords={};
function obsValueText(m){if(!m||m.value==null)return `不可测（${OBS_REASON_TEXT[m?.reason]||m?.reason||'关键点不足'}）`;return m.unit==='deg'?`${(+m.value).toFixed(1)}°`:`${(+m.value).toFixed(2)} ×躯干长`;}
async function renderObservations(){
  if(!selected||!$('observation-list'))return;
  try{
    for(const config of OBSERVATION_STAGES)observationRecords[config.id]=await api.stageObservations(config.id);
  }catch(e){console.error(e);$('observation-info').textContent='观察记录读取失败：'+e.message;return;}
  $('observation-list').innerHTML=OBSERVATION_STAGES.map(config=>{
    const records=observationRecords[config.id]||[];
    const mine=[...records].reverse().find(r=>r.video_id===selected.id);
    const summary=summarizeObservations(records,config.id);
    const current=!mine?'<p class="caption">这一杆还没有记录观察值。</p>'
      :mine.status!=='measured'?`<p class="caption">这一杆不可测：${esc(OBS_REASON_TEXT[mine.reason_code]||mine.reason_code||'')}</p>`
      :Object.entries(mine.values||{}).map(([k,m])=>`<div class="observation-row"><span>${esc(OBS_MEASURE_LABELS[k]||k)}</span><strong>${esc(obsValueText(m))}</strong></div>`).join('');
    const dist=Object.entries(summary.measures).map(([k,s])=>`${esc(OBS_MEASURE_LABELS[k]||k)}：中位数 ${s.median} · 范围 ${s.min}–${s.max}（${s.count} 杆）`).join('；');
    return `<div class="observation-stage"><div class="section-heading"><h4>${esc(config.name)}</h4><span class="badge">观察期 · 待校准</span></div>${current}<p class="caption">已积累 ${summary.swings} 杆观察（${summary.measured} 杆可测）${dist?' · '+dist:''}。满 ${config.calibration.minSamples} 杆后进入校准。</p></div>`;
  }).join('');
}
on('observation-record','click',async()=>{
  available();const a=selected?.analysis;if(!a)throw Error('这杆还没有分析，先完成动作分析并确认关键时刻。');
  const trailSide=user?.hand==='left'?'left':'right';
  for(const config of OBSERVATION_STAGES){
    const measured=STAGE_MEASURERS[config.id](a.frames,a.markers,a.aspect,{angle:selected.angle,trailSide});
    await api.saveStageObservation({stageId:config.id,method:measured.method,videoId:selected.id,status:measured.status,reason:measured.reason,values:measured.measures,details:measured.details,markers:{address:a.markers?.address??null,top:a.markers?.top??null,impact:a.markers?.impact??null},analysisVersion:a.version||null,angle:selected.angle});
  }
  await renderObservations();toast('这一杆的观察值已记录（观察期 · 待校准，不产生判定）。');
});
on('reference','click',async()=>{available();await api.update(selected.id,{is_reference:!selected.is_reference});selected.is_reference=selected.is_reference?0:1;renderAnalysis();toast(selected.is_reference?'已设为参考挥杆；不会计入个人进步统计。':'已取消参考标记。');});
on('player','loadedmetadata',()=>$('page-analysis').classList.toggle('portrait-video',$('player').videoHeight>$('player').videoWidth));
on('fullscreen-video','click',async()=>{available();await document.querySelector('.play-stage').requestFullscreen();});
on('insights','click',async e=>{const button=e.target.closest('[data-seek]');if(!button)return;available();$('player').pause();await seek($('player'),+button.dataset.seek);});
on('hogan-panel','click',async e=>{const source=e.target.closest('[data-study-source]');if(source){await api.studySource(source.dataset.studySource);return;}const b=e.target.closest('[data-seek]');if(b){available();$('player').pause();await seek($('player'),+b.dataset.seek);}});
on('hogan-lead-side','change',async()=>{try{available();const a=selected.analysis;if(!a)return;const next={...a,hoganLeadSide:$('hogan-lead-side').value};await api.update(selected.id,{analysis:next});selected.analysis=next;renderAnalysis();}catch(e){renderAnalysis();throw e;}});
for(const id of ['compare-a','compare-b'])on(id,'loadedmetadata',()=>$(id).classList.toggle('portrait-video',$(id).videoHeight>$(id).videoWidth));
on('speed','change',()=>$('player').playbackRate=+$('speed').value);on('prev-frame','click',()=>{$('player').pause();$('player').currentTime=Math.max(0,$('player').currentTime-1/30);});on('next-frame','click',()=>{$('player').pause();$('player').currentTime=Math.min($('player').duration,$('player').currentTime+1/30);});
on('save-capture-time','click',async()=>{available();const value=$('captured-at').value;const captured_at=value?new Date(value).toISOString():null;await api.update(selected.id,{captured_at});selected.captured_at=captured_at;selected.captured_source=captured_at?'manual':'unknown';await refresh();renderAnalysis();toast('拍摄时间已保存。');});
on('save-notes','click',async()=>{await api.update(selected.id,{notes:$('notes').value});selected.notes=$('notes').value;toast('练习笔记已保存。');});
on('export-video','click',async()=>{available();if(await api.exportVideo(selected.id))toast('视频已导出。');});
on('delete-video','click',async()=>{available();if(await api.delete(selected.id)){selected=null;await refresh();showPage('library');toast('已删除资料库中的视频及分析记录。');}});
function seek(video,t){return new Promise((resolve,reject)=>{if(Math.abs(video.currentTime-t)<.001&&video.readyState>=2){resolve();return;}const timer=setTimeout(()=>{cleanup();reject(Error('视频定位超时，请缩短片段或转换为 H.264 MP4。'));},6000);const done=()=>{cleanup();resolve();};const cleanup=()=>{clearTimeout(timer);video.removeEventListener('seeked',done);};video.addEventListener('seeked',done);video.currentTime=t;});}
let seq=0;
function workerCall(type,extras={}){return new Promise((resolve,reject)=>{const target=worker,id=++seq;const timer=setTimeout(()=>{cleanup();reject(Error('本地模型响应超时。'));},60000);const cleanup=()=>{clearTimeout(timer);target.removeEventListener('message',receive);target.removeEventListener('error',fail);};const receive=e=>{if(e.data.id!==id)return;cleanup();e.data.ok?resolve(e.data):reject(Error(e.data.error));};const fail=e=>{cleanup();reject(Error(e.message||'无法启动本地分析模型。'));};target.addEventListener('message',receive);target.addEventListener('error',fail);target.postMessage({id,type,...extras},extras.bitmap?[extras.bitmap]:[]);});}
on('cancel-analysis','click',()=>{cancelled=true;$('analysis-status').textContent='正在取消，原视频和已有分析会保留…';});
on('analyze','click',async()=>{
  available();const start=+$('clip-start').value,end=+$('clip-end').value,video=$('player'),duration=selected.duration||video.duration;
  if(!video.videoWidth||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>duration+.05||end<=start||end-start>20)throw Error('请选择视频范围内 0–20 秒的单次挥杆片段。');
  busy=true;$('user-select').disabled=true;cancelled=false;video.pause();video.controls=false;const oldTime=video.currentTime;$('analyze').disabled=true;$('cancel-analysis').hidden=false;$('analysis-progress').hidden=false;$('analysis-progress').value=0;$('analysis-status').textContent='正在启动本地动作识别模型…';
  try{
    worker=new Worker(new URL('./pose-worker.js',import.meta.url));await workerCall('init');
    const frames=[],step=1/30,count=Math.ceil((end-start)/step);
    for(let i=0;i<count;i++){
      if(cancelled)throw Error('已取消分析，原视频和已有结果未更改。');const t=start+i*step;await seek(video,t);if(Math.abs(video.currentTime-t)>.06)throw Error('这个视频无法精确定位，请先转换成 H.264 MP4 再分析。');const bitmap=await createImageBitmap(video);const response=await workerCall('frame',{bitmap,t:i*1000/30+1});frames.push({t:+video.currentTime.toFixed(4),p:response.p,poseCount:response.poseCount});
      $('analysis-progress').value=(i+1)/count*100;if(i%6===0)$('analysis-status').textContent=`正在分析 ${Math.round((i+1)/count*100)}% · ${i+1}/${count} 帧`;
    }
    if(cancelled)throw Error('已取消分析。');const markers=suggestMarkers(frames,video.videoWidth/video.videoHeight)||{address:start,top:null,impact:null,confirmed:false,settledAt:null,settledSource:'auto'};
    const captureTiming=captureTimingFromChoice($('timing-choice')?.value||'unknown',selected.source_fps??null);
    const a={version:ANALYSIS_VERSION,model:MODEL,created:new Date().toISOString(),clip:{start,end},aspect:video.videoWidth/video.videoHeight,samplingFPS:30,frames,markers,captureTiming,freezeConfig:{...SETTLED_CONFIG},metrics:metrics(frames,markers,video.videoWidth/video.videoHeight,captureTiming)};
    a.hoganLeadSide=selected.analysis?.hoganLeadSide||'unknown';
    const changes={analysis:a};if(selected.angle_source==='auto'){const view=detectView(frames,a.aspect,{start:Math.max(start,(markers.address??start)-.5),end:markers.address!=null?markers.address+.05:start+.65});Object.assign(changes,{angle:view.angle,angle_source:'auto',angle_note:view.reason});}
    await api.update(selected.id,changes);Object.assign(selected,changes);renderAnalysis();renderStage();renderObservations();toast(a.metrics.coverage<.5?'主要身体点经常不可见。请检查全身入镜、光线和遮挡。':'动作识别完成，请核对三个关键时刻。');
  }catch(e){$('analysis-status').textContent=e.message;throw e;}finally{worker?.terminate();worker=null;await seek(video,oldTime).catch(()=>{});busy=false;$('user-select').disabled=false;video.controls=true;$('analyze').disabled=false;$('cancel-analysis').hidden=true;$('analysis-progress').hidden=true;}
});
document.querySelectorAll('[data-marker]').forEach(b=>b.onclick=()=>{try{available();const a=selected.analysis,t=$('player').currentTime;if(t<a.clip.start||t>a.clip.end)throw Error('请在已分析的片段内选择时刻。');a.markers[b.dataset.marker]=t;if(b.dataset.marker==='settledAt')a.markers.settledSource='manual';a.markers.confirmed=false;a.metrics=metrics(a.frames,a.markers,a.aspect,a.captureTiming);renderAnalysis();}catch(e){toast(e.message,true);}});
on('confirm-markers','click',async()=>{available();const a=selected.analysis,m=a.markers;if(![m.address,m.top,m.impact].every(Number.isFinite)||!(m.address<m.top&&m.top<m.impact))throw Error('请按起杆 → 顶点 → 击球附近的顺序设置三个时刻。');if(m.settledAt!=null&&!(m.settledAt<m.address))throw Error('站定点必须早于起杆时刻。');m.confirmed=true;a.metrics=metrics(a.frames,m,a.aspect,a.captureTiming);await api.update(selected.id,{analysis:a});renderAnalysis();renderStage();renderObservations();toast(a.metrics.tempo==null?'关键时刻已保存，但可见帧不足或时序不合理，暂不生成指标。':'指标已计算并保存到个人历史记录。');});
on('timing-choice','change',async()=>{try{available();const a=selected.analysis;if(!a)return;a.captureTiming=captureTimingFromChoice($('timing-choice').value,selected.source_fps??null);a.metrics=metrics(a.frames,a.markers,a.aspect,a.captureTiming);await api.update(selected.id,{analysis:a});renderAnalysis();toast('时间基线已更新，冻结时长已按新基线重算。');}catch(e){renderAnalysis();throw e;}});
const edges=[[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28],[27,31],[28,32]];
function drawOverlay(){requestAnimationFrame(drawOverlay);if(page!=='analysis')return;const canvas=$('overlay'),video=$('player'),box=canvas.getBoundingClientRect();if(canvas.width!==Math.round(box.width)||canvas.height!==Math.round(box.height)){canvas.width=Math.round(box.width);canvas.height=Math.round(box.height);}const ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);const a=selected?.analysis;if(!$('show-pose').checked||!a||busy)return;const f=nearest(a.frames,video.currentTime);if(!f||Math.abs(f.t-video.currentTime)>.07)return;const scale=Math.min(canvas.width/video.videoWidth,canvas.height/video.videoHeight),w=video.videoWidth*scale,h=video.videoHeight*scale,ox=(canvas.width-w)/2,oy=(canvas.height-h)/2;const point=p=>[ox+p.x*w,oy+p.y*h];ctx.strokeStyle='#c1ef85';ctx.lineWidth=2;for(const [i,j]of edges){if((f.p[i]?.visibility||0)<.65||(f.p[j]?.visibility||0)<.65)continue;ctx.beginPath();ctx.moveTo(...point(f.p[i]));ctx.lineTo(...point(f.p[j]));ctx.stroke();}ctx.fillStyle='#e8f4d2';for(const p of f.p){if(p.visibility<.65)continue;ctx.beginPath();ctx.arc(...point(p),3,0,2*Math.PI);ctx.fill();}if(a.markers?.confirmed){const base=nearest(a.frames,a.markers.address)?.p?.[0];if(base?.visibility>=.65){ctx.strokeStyle='#edc68d';ctx.setLineDash([5,5]);const [x,y]=point(base);ctx.beginPath();ctx.arc(x,y,13,0,Math.PI*2);ctx.stroke();ctx.setLineDash([]);}}}
requestAnimationFrame(drawOverlay);
on('open-compare','click',async()=>{available();const other=videos.find(v=>v.id===$('compare-select').value);if(!other)return;comparePair=[selected,other];showPage('compare');await Promise.all([loadVideo($('compare-a'),media(selected.id)),loadVideo($('compare-b'),media(other.id))]);$('compare-title-a').textContent=`当前 · ${selected.title}`;$('compare-title-b').textContent=`所选 · ${other.title}`;const aligned=comparePair.every(v=>v.analysis?.markers?.confirmed);$('compare-mode').textContent=aligned?'按已确认顶点对齐':'按视频起点对齐';$('compare-description').textContent=aligned?'同步播放会对齐两段视频的顶点；任一片段结束时同时暂停。可分别拖动视频检查细节。':'请先分析并确认两段视频的关键时刻，才能按顶点对齐。';$('compare-metrics').innerHTML='<div class="comparison-row"><span>测量项目</span><span>当前视频</span><span>所选视频</span></div>'+[['上下杆时长比','tempo',' : 1'],['头部位移 / 躯干长度','headTravel','%'],['躯干投影角变化','torsoChange','°']].map(([label,key,unit])=>`<div class="comparison-row"><span>${label}</span>${comparePair.map(v=>`<span>${fmt(v.analysis?.metrics?.[key],key==='tempo'?2:1)} ${unit}</span>`).join('')}</div>`).join('');if(selected.angle!==other.angle||selected.club!==other.club||selected.setup!==other.setup)$('compare-description').textContent+=' 两段视频拍摄条件或球杆不同，数值差异不能直接代表动作进步。';resetCompare();});
function offsets(){const confirmed=comparePair?.every(v=>v.analysis?.markers?.confirmed);return confirmed?comparePair.map(v=>v.analysis.markers.top):[0,0];}
function resetCompare(){pausePlayers();const os=offsets();$('compare-a').currentTime=os[0];$('compare-b').currentTime=os[1];if(comparePair?.some(v=>v.is_reference)&&!$('compare-description').textContent.includes('参考挥杆'))$('compare-description').textContent+=' 参考挥杆可能来自不同人物或拍摄条件，指标只供观察，不能直接据此判断好坏。';}
let syncRAF;
function stopCompare(){cancelAnimationFrame(syncRAF);$('compare-a').pause();$('compare-b').pause();}
on('compare-play','click',async()=>{const a=$('compare-a'),b=$('compare-b'),os=offsets(),before=Math.min(...os);stopCompare();a.currentTime=os[0]-before;b.currentTime=os[1]-before;a.playbackRate=b.playbackRate=+$('compare-speed').value;await Promise.all([a.play(),b.play()]);function sync(){if(page!=='compare'||a.ended||b.ended||a.paused||b.paused){stopCompare();return;}const desired=a.currentTime-os[0]+os[1];if(desired>=b.duration){stopCompare();return;}if(Math.abs(b.currentTime-desired)>.08)b.currentTime=Math.max(0,desired);syncRAF=requestAnimationFrame(sync);}syncRAF=requestAnimationFrame(sync);});
on('compare-pause','click',stopCompare);on('compare-reset','click',resetCompare);on('compare-speed','change',()=>{$('compare-a').playbackRate=$('compare-b').playbackRate=+$('compare-speed').value;});on('back-analysis','click',()=>{stopCompare();showPage('analysis');});
function renderProgressGroups(){const groups=new Map();for(const v of videos.filter(v=>!v.is_reference)){const key=JSON.stringify([v.angle,v.club,v.setup]);if(!groups.has(key))groups.set(key,v);}const list=[...groups.values()];$('progress-group').innerHTML=list.length?list.map(v=>`<option value="${esc(v.id)}">${esc(v.club)} · ${angleName(v.angle)} · ${esc(v.setup)}</option>`).join(''):'<option value="">还没有练习记录</option>';renderProgress();}
function renderProgress(){const ref=videos.find(v=>v.id===$('progress-group').value);if(!ref){$('progress-content').innerHTML='<div class="empty"><h2>进步从第一段记录开始</h2><p>导入挥杆，确认分析结果后，就能在这里观察长期变化。</p></div>';return;}const summary=progressSummary(videos,ref);const list=videos.filter(v=>!v.is_reference&&v.angle===ref.angle&&v.club===ref.club&&v.setup===ref.setup);let content;
  if(summary.enough){const change=summary.recentSD-summary.earlySD;content=`<div class="trend-box"><p class="eyebrow">TEMPO CONSISTENCY</p><h2>最近三杆的节奏波动${Math.abs(change)<.05?'接近早期水平':change<0?'有所减小':'有所增大'}</h2><p>对比最早三杆和最近三杆的上下杆时长比标准差。波动减小表示这项指标更一致，不代表击球效果一定改善。</p><div class="trend-stats"><div><span>早期三杆 · 时长比标准差</span><strong>${fmt(summary.earlySD,2)}</strong></div><div><span>最近三杆 · 时长比标准差</span><strong>${fmt(summary.recentSD,2)}</strong></div></div><p class="caption">共 ${summary.count} 段有效记录；拍摄条件由你填写，请保持镜头位置、高度和构图一致。当前为小样本描述，不作统计显著性判断。</p></div>`;}
  else content=`<div class="trend-box"><h2>正在建立你的个人基线</h2><p>这一组已有 ${summary.count} 段可比较的有效分析。至少需要 6 段有拍摄时间的同条件视频，并确认关键时刻，才会比较早期与近期的节奏一致性。</p></div>`;
  content+='<table class="progress-table"><thead><tr><th>练习时间</th><th>视频</th><th>时长比</th><th>头部位移</th><th>顶点升高</th><th>状态</th></tr></thead><tbody>'+list.map(v=>`<tr><td>${shotStamp(v)}</td><td><button data-open="${esc(v.id)}">${esc(v.title)}</button></td><td>${fmt(v.analysis?.metrics?.tempo,2)}</td><td>${fmt(v.analysis?.metrics?.headTravel)}%</td><td>${signed(v.analysis?.metrics?.bodyRiseTop)}%</td><td>${v.analysis?.markers?.confirmed?'已确认':v.analysis?'待确认':'待分析'}</td></tr>`).join('')+'</tbody></table>';$('progress-content').innerHTML=content;$('progress-content').querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openVideo(b.dataset.open).catch(e=>toast(e.message,true)));}
on('progress-group','change',renderProgress);
function renderHome(){const recent=videos.slice(0,3);$('home-recent').innerHTML=recent.length?recent.map(v=>`<button class="home-recent-card" data-home-video="${esc(v.id)}"><strong>${esc(v.title)}</strong><span>${shotStamp(v)} · ${angleName(v.angle)} →</span></button>`).join(''):'<p class="muted">上传第一段视频，开始留下你的练习记录。</p>';}
on('home-recent','click',async e=>{const b=e.target.closest('[data-home-video]');if(b)await openVideo(b.dataset.homeVideo);});
on('analysis-angle','change',async()=>{try{available();}catch(e){renderAnalysis();throw e;}const value=$('analysis-angle').value;let view={angle:value,source:'manual',reason:'由你修正的机位。'};if(value==='auto'){const a=selected.analysis;view=a?detectView(a.frames,a.aspect,{start:Math.max(a.clip.start,(a.markers?.address??a.clip.start)-.5),end:(a.markers?.address??a.clip.start)+.05}):{angle:'unknown',source:'auto',reason:'分析动作后自动识别。'};}const changes={angle:view.angle,angle_source:view.source,angle_note:view.reason};await api.update(selected.id,changes);Object.assign(selected,changes);renderAnalysis();});
window.addEventListener('beforeunload',e=>{if(busy){e.preventDefault();e.returnValue='';}});
try{profiles=await api.profiles();$('user-select').innerHTML=profiles.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.name)+'</option>').join('');await enter(await api.currentProfile());$('user-select').disabled=false;}catch(e){$('startup-status').textContent='无法打开资料库：'+e.message;}
