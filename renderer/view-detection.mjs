export const angleName=angle=>({face:'正面',side:'侧面',dtl:'后方沿目标线',other:'其他／斜拍',unknown:'无法确定',auto:'自动识别'}[angle]||'无法确定');
export const knownView=angle=>['face','side','dtl'].includes(angle);
const good=p=>p&&p.visibility>=.6&&Number.isFinite(p.x)&&Number.isFinite(p.y);

// Conservative address-window geometry, not a trained camera-angle classifier.
// Never vote over the whole swing: shoulder rotation would change the answer.
// A side silhouette does not establish the camera's alignment to the target line.
export function detectView(frames,aspect=16/9,{start=frames[0]?.t||0,end=start+.65}={}){
  const chosen=frames.filter(f=>f.t>=start&&f.t<=end);
  const result=(angle,reason,count=0)=>({angle,source:'auto',reason,samples:count,version:'address-geometry-1'});
  if(chosen.some(f=>f.poseCount>1))return result('unknown','画面中有多人，无法确定要分析的人。');
  const observed=chosen.filter(f=>[11,12,23,24].every(i=>good(f.p?.[i])));
  if(observed.length<4||observed.length<chosen.length*.75||observed.some((f,i)=>i&&f.t-observed[i-1].t>.26))return result('unknown','准备阶段的肩髋点不足，未强行归类。');
  const ratios=observed.flatMap(f=>{
    const p=f.p,scale=Math.hypot(((p[11].x+p[12].x)-(p[23].x+p[24].x))*aspect/2,((p[11].y+p[12].y)-(p[23].y+p[24].y))/2);
    if(scale<.05)return [];
    const shoulder=Math.abs(p[11].x-p[12].x)*aspect/scale,hip=Math.abs(p[23].x-p[24].x)*aspect/scale;
    const front=shoulder>.55&&hip>.33&&[0,2,5].every(i=>good(p[i]))&&p[11].x>p[12].x;
    return [{angle:front?'face':shoulder<.38&&hip<.3?'side':'other',shoulder,hip}];
  });
  if(ratios.length<4)return result('unknown','人物太小或关键点不完整。');
  const shoulders=ratios.map(r=>r.shoulder),hips=ratios.map(r=>r.hip);
  if(Math.max(...shoulders)-Math.min(...shoulders)>.4||Math.max(...hips)-Math.min(...hips)>.3)return result('unknown','准备阶段姿态变化较大，机位暂不确定。',ratios.length);
  const angle=['face','side'].find(a=>ratios.filter(r=>r.angle===a).length/ratios.length>=.75);
  if(!angle)return result('other','可能是斜拍、背面或镜像；目前不能可靠区分。',ratios.length);
  return result(angle,angle==='face'?'准备阶段双肩、双髋展开，面部点可见；初步判断为正面。':`准备阶段肩髋投影较窄，初步判断为侧面；不能仅凭人体确认沿目标线。`,ratios.length);
}
