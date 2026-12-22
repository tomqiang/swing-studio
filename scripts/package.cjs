const fs=require('node:fs/promises');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
async function run(){
  const folder=process.env.SWING_PACKAGE_VERSIONED==='1'?`Swing Studio v${require('../package.json').version}`:'Swing Studio';
  const out=path.join(root,'dist',folder);
  const electron=path.dirname(require('electron'));
  await fs.mkdir(out,{recursive:true});
  await fs.cp(electron,out,{recursive:true});
  const app=path.join(out,'resources','app');await fs.mkdir(app,{recursive:true});
  for(const name of ['package.json','main.cjs','preload.cjs','store.cjs','importer.cjs','source-archive.cjs','import-queue.cjs','pending-imports.cjs','phone-transfer.cjs','phone','renderer','vendor','models','README.md','RESEARCH.md','THIRD-PARTY-NOTICES.md'])await fs.cp(path.join(root,name),path.join(app,name),{recursive:true});
  try {await fs.unlink(path.join(out,'Swing Studio.exe'));}catch(e){if(e.code!=='ENOENT')throw e;}
  await fs.rename(path.join(out,'electron.exe'),path.join(out,'Swing Studio.exe'));
  console.log('Portable Windows app:',path.join(out,'Swing Studio.exe'));
}
run().catch(e=>{console.error(e);process.exitCode=1;});
