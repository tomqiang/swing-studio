import { metrics, comparable, freezeBaseline } from './analysis.mjs';

const good=p=>p&&p.visibility>=.65&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const median=xs=>{const s=[...xs].sort((a,b)=>a-b);return s.length%2?s[s.length>>1]:(s[s.length/2-1]+s[s.length/2])/2;};
const value=n=>n.toFixed(1);
const at=(label,time)=>({label,time});

// Explanations of measured 2D evidence, not a golf fault classifier or an LLM.
// Preview metrics are deliberately separate from saved/confirmed history metrics.
export function swingInsights(video,videos=[]){
  const a=video.analysis;
  if(!a)return {state:'empty',title:'这一杆，先看哪里？',summary:'点击上方“分析动作”，查看节奏、头部移动和身体姿态变化，并跳回对应画面。',cards:[]};
  const markers=a.markers,provisional=!markers?.confirmed;
  const ordered=markers&&[markers.address,markers.top,markers.impact].every(Number.isFinite)&&markers.address<markers.top&&markers.top<markers.impact;
  if(!ordered)return {state:'incomplete',title:'先标出三个关键时刻',summary:'已识别身体位置，但尚未找到完整的起杆、顶点和击球附近。请在下方逐个设置，才能解释这一杆。',cards:[]};
  const m=metrics(a.frames,{...markers,confirmed:true},a.aspect,a.captureTiming);
  if(m.headTravel==null||m.tempo==null)return {state:'limited',title:'这段画面的依据还不充分',summary:'起杆到击球附近的身体点缺失、遮挡较长，或所选时长不合理。先核对下方三个时刻；下次固定镜头，让头部、肩髋和双脚完整入镜。',cards:[]};

  const frames=a.frames.filter(f=>f.t>=markers.address&&f.t<=markers.impact&&!(f.poseCount>1)&&[0,11,12,23,24].every(i=>good(f.p?.[i])));
  const first=frames[0],aspect=a.aspect||16/9;
  const tilt=p=>Math.atan2(((p[11].x+p[12].x)-(p[23].x+p[24].x))*aspect,(p[23].y+p[24].y)-(p[11].y+p[12].y))*180/Math.PI;
  const peakHead=frames.reduce((best,f)=>Math.hypot((f.p[0].x-first.p[0].x)*aspect,f.p[0].y-first.p[0].y)>Math.hypot((best.p[0].x-first.p[0].x)*aspect,best.p[0].y-first.p[0].y)?f:best,first);
  const peakTorso=frames.reduce((best,f)=>Math.abs(tilt(f.p)-tilt(first.p))>Math.abs(tilt(best.p)-tilt(first.p))?f:best,first);
  const dx=(peakHead.p[0].x-first.p[0].x)*aspect,dy=peakHead.p[0].y-first.p[0].y;
  const direction=Math.hypot(dx,dy)<.005?'位置接近起杆画面':`相对起杆画面主要向画面${Math.abs(dx)>Math.abs(dy)?dx>0?'右':'左':dy>0?'下':'上'}移动`;
  const phase=peakHead.t<=markers.top?'上杆阶段':'下杆阶段';
  const history=videos.filter(v=>v.id!==video.id&&!v.is_reference&&v.captured_at&&video.captured_at&&(v.captured_at<video.captured_at||(v.captured_at===video.captured_at&&(v.source_start??0)<(video.source_start??0)))&&comparable(v,video)&&v.analysis?.markers?.confirmed&&['tempo','headTravel','torsoChange'].every(k=>Number.isFinite(v.analysis.metrics?.[k]))).sort((a,b)=>b.captured_at.localeCompare(a.captured_at)||(b.source_start||0)-(a.source_start||0)).slice(0,5);
  const baseline=history.length>=3&&!video.is_reference&&!provisional?Object.fromEntries(['tempo','headTravel','torsoChange'].map(k=>[k,median(history.map(v=>v.analysis.metrics[k]))])):null;
  function comparison(key,unit){
    if(!baseline)return '';
    const delta=m[key]-baseline[key];
    return `与此前 ${history.length} 杆同条件记录的中位数 ${baseline[key].toFixed(key==='tempo'?2:1)}${unit} 相比，${Math.abs(delta)<.05?'接近':`${delta>0?'增加':'减少'} ${Math.abs(delta).toFixed(key==='tempo'?2:1)}${unit}`}。这只说明变化，不代表好坏。`;
  }
  const cards=[
    {id:'tempo',title:'节奏：上杆与下杆如何衔接',observation:`上杆 ${m.backswing.toFixed(2)} 秒，下杆 ${m.downswing.toFixed(2)} 秒，时长比 ${m.tempo.toFixed(2)} : 1。`,meaning:comparison('tempo','')||'这个比例描述你的节奏；单杆数值没有统一的优劣标准。',advice:baseline?'下一组录 3 杆同球杆练习，记录击球感觉；观察满意的几杆能否重复相近节奏，每次只试一种节奏调整。':'先核对顶点与击球附近，再录 3 杆同球杆、同机位的练习并记录击球感觉，建立自己的节奏基线。',moments:[at('起杆',markers.address),at('顶点',markers.top),at('击球附近',markers.impact)]},    {id:'head',title:`头部：重点复看${phase}`,observation:`鼻部最大二维位移为起杆时躯干长度的 ${value(m.headTravel)}%，发生在 ${peakHead.t.toFixed(2)} 秒；${direction}。`,meaning:comparison('headTravel','% 躯干长度')||'这是画面上的鼻部位移，不是重心，也不能单凭它判断是否“抬头”或“晃动过大”。',advice:`切换“起杆”和“最大位移”两帧，用 0.25× 复看${phase}；核对变化是否连续、镜头是否移动。下次保持同机位，对照击球感觉，不以完全固定头部为目标。`,moments:[at('起杆',markers.address),at('最大位移',peakHead.t)]},
    {id:'torso',title:'躯干：检查姿态变化的时刻',observation:`肩髋中点连线的二维投影角，最大变化 ${value(m.torsoChange)}°，发生在 ${peakTorso.t.toFixed(2)} 秒。`,meaning:comparison('torsoChange','°')||(['dtl','side'].includes(video.angle)?'侧面画面可辅助观察身体轮廓；这个角度不能直接判定提前伸展或转肩是否充分。':video.angle==='face'?'正面机位可辅助观察身体侧向姿态；这个角度不是三维转肩角。':'机位尚不明确，目前只描述二维投影变化；不能推断转肩或身体前倾是否合理。'),advice:'对照起杆与最大变化帧，慢放观察是连续转动还是识别点跳动。下一组保持镜头位置、高度和构图一致，再看这个变化是否重复出现。',moments:[at('起杆',markers.address),at('最大变化',peakTorso.t)]}
  ];
  // Up/down only, so standing up in the backswing is not hidden inside the
  // combined head distance. Older saved analyses lack the stored value; they
  // are left out of the baseline until they are confirmed again.
  if (m.bodyRiseTop != null) {
    const past = history.map(v=>v.analysis.metrics.bodyRiseTop).filter(Number.isFinite);
    const base = past.length>=3&&!video.is_reference&&!provisional ? median(past) : null;
    const move = (n,where)=>n==null?null:Math.abs(n)<1?`${where}与起杆时基本持平`:`${where}比起杆时${n>0?'升高':'下沉'}了躯干长度的 ${value(Math.abs(n))}%`;
    const parts=[move(m.bodyRiseTop,'顶点时身体中心'),move(m.headRiseTop,'顶点时头部'),move(m.bodyRiseImpact,'击球附近身体中心')].filter(Boolean);
    cards.push({id:'rise',title:'起伏：身体有没有升高',observation:`${parts.join('；')}。`,meaning:base!=null?`与此前 ${past.length} 杆同条件记录的顶点中位数 ${base>0?'+':''}${value(base)}% 相比，${Math.abs(m.bodyRiseTop-base)<.05?'接近':`${m.bodyRiseTop>base?'更高':'更低'} ${value(Math.abs(m.bodyRiseTop-base))}%`}。这只说明变化，不代表好坏。`:'这里只算上下方向，不含左右移动，身体中心取肩和髋的中点。镜头移动或手持拍摄会直接影响这个数。',advice:'对照起杆和顶点两帧，看腰带和头顶的高度有没有变。下次把手机固定好，用同一机位录 3 杆，看升高的幅度是否每次都出现。',moments:[at('起杆',markers.address),at('顶点',markers.top),at('击球附近',markers.impact)]});
  }
  // Freeze card only appears when a real-time freeze was actually measured;
  // it describes the duration and never labels it too long or too short.
  if (m.freezeDuration != null) {
    const fb = !provisional && !video.is_reference ? freezeBaseline(videos, video) : null;
    cards.push({id:'freeze',title:'冻结：站定到起杆的时长',observation:`从站定完成到起杆离位，持续静止 ${m.freezeDuration.toFixed(1)} 秒。`,meaning:fb?`与此前 ${fb.count} 杆同条件、同为真实时间基线的记录中位数 ${fb.median.toFixed(1)} 秒相比，${Math.abs(m.freezeDuration-fb.median)<.15?'接近':`${m.freezeDuration>fb.median?'增加':'减少'} ${Math.abs(m.freezeDuration-fb.median).toFixed(1)} 秒`}。这只说明变化，不代表好坏。`:'这是站定后的静止时长，只描述时长本身，不判断长短好坏。积累同条件、且时间基线同为真实时间的记录后，这里会显示与个人基线的差异。',advice:'保持同一机位与时间基线设置，录一组 3 杆同球杆练习，对照每杆的击球感觉，看这个时长是否稳定重复。',moments:[at('站定完成',markers.settledAt),at('起杆',markers.address)].filter(x=>Number.isFinite(x.time))});
  }
  return {state:provisional?'preview':'confirmed',title:provisional?'这一杆的初步解读':'这一杆的动作解读',summary:provisional?'待核对：以下依据自动候选时刻估算。点时间按钮检查画面，确认三个时刻后才会计入历史比较。':baseline?`已确认关键时刻，并与此前 ${history.length} 杆同用户、球杆、机位、拍摄标记的记录比较。`:!video.captured_at?'已确认关键时刻。拍摄时间未知，暂不作先后对比；可在下方补填。':'已确认关键时刻。积累至少 3 杆同条件且有拍摄时间的历史分析后，这里会显示与个人基线的差异。',metrics:m,cards};
}
