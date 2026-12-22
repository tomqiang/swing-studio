// Do not silently keep a whole source as a swing when detection fails.
// Each candidate is judged on its own: `keep` holds the indices that are safe
// to save automatically, `hold` the ones that need a person, with the reason.
// `save` is true only when nothing is held; `partial` when both lists exist.
function problem(r,duration){
  if(!Number.isFinite(r.start)||!Number.isFinite(r.end)||r.start<0||r.end>duration+.05||r.end-r.start<.8||r.end-r.start>20)return '候选片段长度异常，请手动核对。';
  if(r.startReason==='clipped')return '视频可能从上杆中途开始，无法确认完整起点。';
  if(!['settled','lowering'].includes(r.endReason))return '找到上杆，但收杆终点依据不足，请手动核对。';
  return null;
}
export function automaticImportPlan(ranges,duration){
  const none=reason=>({save:false,partial:false,reason,keep:[],hold:[]});
  if(duration>180)return none('超过 3 分钟自动扫描范围，请手动剪辑。');
  if(!ranges.length)return none('未找到完整的挥杆起止，原视频已留待处理。');
  if(ranges.length>100)return none('候选片段过多，请手动核对。');
  const reasons=ranges.map(r=>problem(r,duration));
  // Overlap is a property of the pair: neither side is trusted, including
  // when the other one is already held for its own reason.
  ranges.forEach((a,i)=>ranges.forEach((b,j)=>{if(i<j&&a.start<b.end&&b.start<a.end){reasons[i]||='候选片段重叠，请手动核对。';reasons[j]||='候选片段重叠，请手动核对。';}}));
  const keep=[],hold=[];reasons.forEach((reason,index)=>reason?hold.push({index,reason}):keep.push(index));
  if(!hold.length)return {save:true,partial:false,keep,hold};
  if(!keep.length)return {...none(hold[0].reason),hold};
  return {save:false,partial:true,keep,hold,reason:`已自动保存 ${keep.length} 杆，另外 ${hold.length} 杆需要核对：第 ${hold.map(h=>h.index+1).join('、')} 段，${hold[0].reason}`};
}
// A candidate counts as already saved when it mostly covers the same time.
export function alreadySaved(range,saved){
  return (Array.isArray(saved)?saved:[]).some(s=>Math.min(range.end,s.end)-Math.max(range.start,s.start)>.5*Math.min(range.end-range.start,s.end-s.start));
}
