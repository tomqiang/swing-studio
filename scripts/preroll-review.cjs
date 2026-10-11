const fs=require('node:fs'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
async function main(argv){
  const args={};for(let i=0;i<argv.length;i+=2){if(!['--db','--user','--out'].includes(argv[i])||!argv[i+1])throw Error('Usage: node scripts/preroll-review.cjs --db <copy.sqlite> --user <id> --out <report.json>');args[argv[i].slice(2)]=argv[i+1];}
  if(!args.db||!args.user||!args.out)throw Error('--db, --user and --out are required');
  const db=new DatabaseSync(args.db,{readOnly:true});let reports;
  try{const exists=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='detection_reports'").get();reports=exists?db.prepare("SELECT * FROM detection_reports WHERE user_id=? AND source='auto' ORDER BY created_at,rowid").all(args.user):[];}finally{db.close();}
  const {comparePreroll}=await import('../renderer/clip-preroll.mjs');
  // Earliest saved automatic report per video; no duplicate rescan weighting.
  const seen=new Set();reports=reports.filter(r=>{if(!r.video_id||seen.has(r.video_id))return false;seen.add(r.video_id);return true;});
  const report=comparePreroll(reports);fs.mkdirSync(path.dirname(path.resolve(args.out)),{recursive:true});fs.writeFileSync(args.out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({samples:report.samples,beforeShortCount:report.beforeShortCount,proposedShortCount:report.proposedShortCount,note:report.note}));
}
if(require.main===module)main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
