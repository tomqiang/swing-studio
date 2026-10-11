// Do not silently keep a whole source as a swing when detection fails.
export function automaticImportPlan(ranges,duration){
  if(duration>180)return {save:false,reason:'超过 3 分钟自动扫描范围，请手动剪辑。'};
  if(!ranges.length)return {save:false,reason:'未找到完整的挥杆起止，原视频已留待处理。'};
  if(ranges.length>100)return {save:false,reason:'候选片段过多，请手动核对。'};
  if(ranges.some(r=>r.startReason==='clipped'))return {save:false,reason:'视频可能从上杆中途开始，无法确认完整起点。'};
  if(ranges.some(r=>!['settled','lowering'].includes(r.endReason)))return {save:false,reason:'找到上杆，但收杆终点依据不足，请手动核对。'};
  if(ranges.some((r,i)=>!Number.isFinite(r.start)||!Number.isFinite(r.end)||r.start<0||r.end>duration+.05||r.end-r.start<.8||r.end-r.start>20||(i&&r.start<ranges[i-1].end)))return {save:false,reason:'候选片段重叠或长度异常，请手动核对。'};
  return {save:true};
}
