'use strict';
const fs=require('node:fs'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const finite=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
function generateDraft(dbPath,userId){
  if(!userId)throw Error('必须显式指定 --user，避免混入其他档案。');
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try{
    if(!db.prepare('SELECT id FROM users WHERE id=?').get(userId))throw Error('档案不存在。');
    const entries=[],warnings=[];
    for(const row of db.prepare('SELECT id,analysis FROM videos WHERE user_id=? AND analysis IS NOT NULL ORDER BY id').all(userId)){
      let a;try{a=JSON.parse(row.analysis);}catch{warnings.push(`${row.id}: invalid analysis JSON`);continue;}
      if(!a||typeof a!=='object'){warnings.push(`${row.id}: invalid analysis`);continue;}
      const m=a.markers||{};
      entries.push({videoId:row.id,reviewStatus:'draft',labeledBy:'',labeledAt:'',
        systemProposal:{markers:{address:finite(m.address),top:finite(m.top),impact:finite(m.impact)},settled:finite(m.settledAt),markersConfirmed:m.confirmed===true},
        markers:{address:null,top:null,impact:null},settled:null,
        stage1:{checkPerformed:null,clubheadPosition:null,clubface:null},notes:''});
    }
    return {version:2,kind:'calibration-draft',userId,generatedAt:new Date().toISOString(),warnings,entries};
  }finally{db.close();}
}
function finalizeDraft(draft){
  if(draft?.kind!=='calibration-draft'||!Array.isArray(draft.entries))throw Error('需要 calibration-draft 文件。');
  const seen=new Set(),samples=[];
  for(const entry of draft.entries){
    if(!entry||typeof entry.videoId!=='string'||!entry.videoId||seen.has(entry.videoId))throw Error('videoId 缺失或重复。');seen.add(entry.videoId);
    if(entry.reviewStatus==='excluded')continue;
    if(entry.reviewStatus!=='reviewed'||!entry.labeledBy?.trim()||!entry.labeledAt||!Number.isFinite(Date.parse(entry.labeledAt)))throw Error(`${entry.videoId}: 请逐帧核对，填写标注人、日期与 reviewed；不采用的条目标 excluded。`);
    const markers=entry.markers||{},times=['address','top','impact'].map(k=>markers[k]);
    if(times.some(v=>v!=null)&&(!times.every(v=>finite(v)!==null)||!(times[0]<times[1]&&times[1]<times[2])))throw Error(`${entry.videoId}: markers 必须全空或为依次递增的剪辑秒数。`);
    if(entry.settled!=null&&(finite(entry.settled)===null||finite(markers.address)===null||entry.settled>=markers.address))throw Error(`${entry.videoId}: 站定点必须早于起杆。`);
    const stage=entry.stage1||{};
    for(const [key,allowed] of Object.entries({checkPerformed:['done','not_done','unclear'],clubheadPosition:['outside','inside','unclear'],clubface:['square','sky','unclear'],verdict:['PASS','FAIL','UNCERTAIN']}))if(stage[key]!=null&&!allowed.includes(stage[key]))throw Error(`${entry.videoId}: ${key} 无效。`);
    if(times.every(v=>v==null)&&!stage.verdict&&!stage.checkPerformed)throw Error(`${entry.videoId}: 没有人工标注内容。`);
    samples.push({videoId:entry.videoId,reviewStatus:'reviewed',labeledBy:entry.labeledBy.trim(),labeledAt:entry.labeledAt,markers:{address:markers.address??null,top:markers.top??null,impact:markers.impact??null},settled:entry.settled??null,stage1:stage,notes:entry.notes||''});
  }
  return {version:2,kind:'human-calibration',userId:draft.userId,samples};
}
function writeNew(file,value){fs.mkdirSync(path.dirname(path.resolve(file)),{recursive:true});fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});}
function main(argv){
  const args={};for(let i=0;i<argv.length;i+=2){if(!['--db','--user','--draft','--out'].includes(argv[i])||!argv[i+1])throw Error('生成：--db <backup.sqlite> --user <id> --out <draft.json>；人工完成后：--draft <draft.json> --out <reviewed.json>');args[argv[i].slice(2)]=argv[i+1];}
  if(!args.out||!!args.draft===!!args.db)throw Error('请选择生成草稿或导出人工标注，并指定 --out。');
  const value=args.draft?finalizeDraft(JSON.parse(fs.readFileSync(args.draft,'utf8'))):generateDraft(args.db,args.user);writeNew(args.out,value);console.log(`已保存 ${value.entries?.length??value.samples.length} 条到 ${args.out}；草稿不得作为金标准。`);
}
if(require.main===module){try{main(process.argv.slice(2));}catch(e){console.error(e.message);process.exitCode=1;}}
module.exports={generateDraft,finalizeDraft,writeNew};
