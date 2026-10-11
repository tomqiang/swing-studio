// Teaching sources and engineering heuristics are deliberately separate.
// No score: a visible 2D feature cannot certify a complete golf technique.
export const HOGAN_VERSION='hogan-observation-1';
export const studySources=[
  {id:'book',label:'书目与版本 · Simon & Schuster'},
  {id:'hogan',label:'Hogan 本人教学原文 · Golf Digest 重刊'},
  {id:'outline',label:'Five Lessons 出版简介与目录 · Perlego'}
];
const good=p=>p&&p.visibility>=.75&&[p.x,p.y].every(n=>Number.isFinite(n)&&n>=0&&n<=1);
const median=xs=>{const s=[...xs].sort((a,b)=>a-b);return (s[Math.floor((s.length-1)/2)]+s[Math.floor(s.length/2)])/2;};
const dist=(a,b,r)=>Math.hypot((a.x-b.x)*r,a.y-b.y);
function angle(p,ids,r){const [a,b,c]=ids.map(i=>p[i]);if(![a,b,c].every(good))return null;const u=dist(a,b,r),v=dist(c,b,r);if(Math.min(u,v)<.04)return null;return Math.acos(Math.max(-1,Math.min(1,(((a.x-b.x)*(c.x-b.x)*r*r)+(a.y-b.y)*(c.y-b.y))/(u*v))))*180/Math.PI;}
function windowSamples(frames,start,end,measure){
  const all=frames.filter(f=>f.t>=start&&f.t<=end);
  if(all.some(f=>f.poseCount>1))return null;
  const samples=all.flatMap(f=>{const n=measure(f.p||[]);return Number.isFinite(n)?[{t:f.t,n}]:[];});
  if(samples.length<4||samples.length<all.length*.8||samples.at(-1).t-samples[0].t<.09||samples[0].t-start>.08||end-samples.at(-1).t>.08||samples.some((s,i)=>i&&s.t-samples[i-1].t>.1))return null;
  const n=median(samples.map(s=>s.n));return {n,spread:Math.max(...samples.map(s=>s.n))-Math.min(...samples.map(s=>s.n)),time:samples.reduce((a,b)=>Math.abs(a.n-n)<Math.abs(b.n-n)?a:b).t,count:samples.length};
}
export function hoganChecks(video){
  const a=video.analysis,m=a?.markers,r=a?.aspect;
  const ordered=m&&[m.address,m.top,m.impact].every(Number.isFinite)&&m.address<m.top&&m.top<m.impact;
  if(!a||!ordered||!Array.isArray(a.frames)||!Number.isFinite(r)||r<=0)return {version:HOGAN_VERSION,summary:'分析动作并核对起杆、顶点和击球附近后，显示 Hogan 学习检查。',cards:[]};
  const ready=!!m.confirmed;
  const base=(id,title,chapter,principle,source)=>({id,title,chapter,principle,source,status:'unavailable',observation:'当前画面不足以判断。',advice:'',moments:[]});
  const moment=(label,time)=>({label,time});
  const knees=base('knees','准备姿势：膝部保留弯曲','第 2 课 · 站姿与姿势','Hogan 的姿势教学强调轻微屈膝。','hogan');
  knees.advice='在起杆画面检查可见膝部，保持自然、有弹性的准备姿势，不要为追求某个角度强行下蹲。';
  knees.moments=[moment('起杆',m.address)];
  if(!['side','dtl'].includes(video.angle))knees.observation='需要侧面轮廓；正面或斜拍不能可靠反映屈膝角度。';
  else {
    // A user label alone is not sufficient: require a profile-shaped torso too.
    const legSamples=[[23,25,27],[24,26,28]].map(ids=>windowSamples(a.frames,m.address-.12,m.address+.06,p=>{
      if(![11,12,23,24].every(i=>good(p[i])))return null;
      const torso=dist({x:(p[11].x+p[12].x)/2,y:(p[11].y+p[12].y)/2},{x:(p[23].x+p[24].x)/2,y:(p[23].y+p[24].y)/2},r);
      if(torso<.08||Math.abs(p[11].x-p[12].x)*r/torso>.45||Math.abs(p[23].x-p[24].x)*r/torso>.35)return null;
      return angle(p,ids,r);
    })).filter(s=>s&&s.spread<=12);
    // Inspect each visible leg; never hide a straighter leg behind the other one.
    if(legSamples.length){const s=legSamples.reduce((a,b)=>a.n>b.n?a:b);knees.status=!ready?'preview':s.n>=174?'review':s.n>=145&&s.n<=167?'observed':'review';knees.observation=`起杆附近 ${s.count} 帧的膝部投影角中位数 ${s.n.toFixed(1)}°（180° 为画面内伸直）；${legSamples.length===1?'仅一侧腿清楚，另一侧未评估':'双侧可见，显示较接近伸直的一侧'}。${s.n>=174?'画面接近伸直，优先复核。':s.n>=145&&s.n<=167?'可见膝部弯曲；不能据此确认松紧或整套站姿正确。':'弯曲程度或透视影响需要复看。'}`;knees.moments.push(moment('测量画面',s.time));knees.method='实验筛选：145–167° 标记可见弯曲，≥174° 提醒复核，其余保留不确定；这些阈值不是书中标准。';}
    else knees.observation='起杆附近腿部遮挡、采样不足、角度不稳定或身体并非清晰侧面；未给出屈膝结论。';
  }
  const arm=base('lead-arm','上杆顶点：前导臂保持伸展','第 3 课 · 上杆','Hogan 的上杆教学强调前导臂保持伸展。','hogan');
  arm.advice='先选起杆画面中朝向击球目标的那条手臂，再对照起杆与顶点；只观察弯折，不刻意把肘关节锁死。';
  arm.moments=[moment('辨认前导臂',m.address),moment('上杆顶点',m.top)];
  const side=a.hoganLeadSide;
  if(!['screen-left','screen-right'].includes(side))arm.observation='先在下方指定前导臂位于起杆画面的哪一侧，以兼容左手挥杆和镜像视频。';
  else if(!['face','side','dtl'].includes(video.angle))arm.observation='机位不明或斜拍，暂不判断手臂伸展。';
  else {
    const identity=windowSamples(a.frames,m.address-.12,m.address+.06,p=>[11,12].every(i=>good(p[i]))&&Math.abs(p[11].x-p[12].x)*r>=.025?(p[11].x<p[12].x?0:1):null);
    if(identity&&identity.spread===0){
      const leftIndex=identity.n===0?11:12,shoulder=side==='screen-left'?leftIndex:(leftIndex===11?12:11);
      const s=windowSamples(a.frames,m.top-.08,m.top+.08,p=>angle(p,[shoulder,shoulder+2,shoulder+4],r));
      if(s&&s.spread<=15){arm.status=!ready?'preview':s.n>=165?'observed':s.n<150?'review':'review';arm.observation=`顶点附近 ${s.count} 帧的前导臂肘部投影角中位数 ${s.n.toFixed(1)}°。${s.n>=165?'画面中接近伸展；二维投影仍可能掩盖真实弯曲。':s.n<150?'画面中可见弯折，建议对照原视频复核。':'处于不确定区间，先复看画面。'}`;arm.method='实验筛选：≥165° 标记投影接近伸展，<150° 优先复核；150–165° 不确定。不是 Hogan 给出的角度范围。';arm.moments.push(moment('测量画面',s.time));}
      else arm.observation='顶点附近肩、肘、腕有遮挡、透视缩短或抖动，无法可靠测量。';
    }else arm.observation='起杆时双肩重叠或位置不稳定，无法按画面左右可靠匹配前导臂。请用更清楚的正面画面复核。';
  }
  const stance=base('stance','站距：结合球杆检查','第 2 课 · 站姿与姿势','书的出版简介以 5 号铁的肩宽站距为参照。','outline');
  stance.observation=`当前球杆：${video.club||'未标记'}。身体模型不能精确定位鞋内缘，暂不把脚踝距离直接判为是否符合书中站距。`;
  stance.advice='正面定格，结合实际球杆对照站距；不要把 5 号铁的参照直接套到所有球杆。';stance.moments=[moment('检查站距',m.address)];
  const grip=base('grip','握杆：双手协调配合','第 1 课 · 握杆','Hogan 强调双手配合的一致性。','hogan');
  grip.observation='全身骨架不能辨认握把与手指接触，也测不到握力；本片不自动判定握杆对错。';grip.advice='补拍双手与握把特写，对照握杆章节；握力需要自己的触觉反馈。';grip.moments=[moment('准备姿势',m.address)];
  const sequence=base('sequence','下杆：髋部带动的衔接','第 4 课 · 下杆','出版简介将髋部启动列为 Hogan 的下杆要点。','outline');
  sequence.observation='二维肩髋点不能可靠测出转动启动顺序；髋部横向移动不能代替髋部旋转。';sequence.advice='从顶点用 0.25× 慢放观察身体与手臂的衔接。精确判断先后需要更高帧率及更完整的运动测量。';sequence.moments=[moment('从顶点复看',m.top),moment('击球附近',m.impact)];
  const cards=[knees,arm,stance,grip,sequence];
  const counts=Object.fromEntries(['observed','review','unavailable','preview'].map(s=>[s,cards.filter(c=>c.status===s).length]));
  return {version:HOGAN_VERSION,cards,summary:ready?`${counts.observed} 项可见相关特征 · ${counts.review} 项值得复核 · ${counts.unavailable} 项无法自动判断。这里只检查可见要点，不计算整套动作的合格分。`:'候选时刻预览：先核对三个关键时刻，再生成正式的学习检查。'};
}
