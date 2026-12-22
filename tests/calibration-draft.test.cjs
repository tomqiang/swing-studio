const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const{Store}=require('../store.cjs'),{generateDraft,finalizeDraft,writeNew}=require('../scripts/calibration-draft.cjs'),{validateManifest,evaluateCalibration}=require('../scripts/calibration-eval.cjs');
const draft=()=>({kind:'calibration-draft',userId:'user',entries:[{videoId:'v',reviewStatus:'draft',systemProposal:{markers:{address:1,top:2,impact:3}},markers:{address:null,top:null,impact:null},settled:null,stage1:{},labeledBy:'',labeledAt:''}]});
test('evaluator reads pre-trimming databases without inventing source offsets',()=>{
  const {DatabaseSync}=require('node:sqlite'),{loadCalibrationData}=require('../scripts/calibration-eval.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-legacy-eval-')),file=path.join(dir,'old.sqlite');
  try{const db=new DatabaseSync(file);db.exec("CREATE TABLE videos(id TEXT,user_id TEXT,analysis TEXT);INSERT INTO videos VALUES('v','owner',NULL)");db.close();const data=loadCalibrationData(file,{userId:'owner'});assert.deepEqual(data.videos.v,{source_start:null,analysis:null});assert.equal(evaluateCalibration({samples:[],...data}).samples,0);}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('draft generator reads only selected profile without modifying DB or inventing human labels',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-draft-')),s=new Store(dir);
  try{const first=s.needUser().id,id=s.save(Buffer.from('clip'),'.mp4',{angle:'dtl'});s.update(id,{analysis:{markers:{address:1,top:2,impact:3,settledAt:.2,confirmed:true}}});const bad=s.save(Buffer.from('clip'),'.mp4',{angle:'dtl'});s.db.prepare('UPDATE videos SET analysis=? WHERE id=?').run('{',bad);
    s.selectProfile(s.profiles()[1].id);const other=s.save(Buffer.from('clip'),'.mp4',{angle:'dtl'});s.update(other,{analysis:{markers:{address:4}}});s.close();
    const db=path.join(dir,'studio.sqlite'),before=fs.readFileSync(db),d=generateDraft(db,first);
    assert.equal(d.entries.length,1);assert.equal(d.entries[0].videoId,id);assert.equal(d.entries[0].systemProposal.markers.top,2);assert.equal(d.entries[0].markers.top,null);assert.equal(d.entries[0].reviewStatus,'draft');assert.equal(d.warnings.length,1);assert.deepEqual(fs.readFileSync(db),before);assert.throws(()=>generateDraft(db,''));assert.throws(()=>generateDraft(db,'missing'));
  }finally{if(s.db.isOpen)s.close();fs.rmSync(dir,{recursive:true,force:true});}
});
test('drafts and unreviewed entries cannot enter evaluator or export',()=>{
  const d=draft();assert.throws(()=>validateManifest(d),/草稿/);assert.throws(()=>finalizeDraft(d),/核对/);assert.throws(()=>validateManifest({samples:[{videoId:'v',reviewStatus:'draft'}]}),/核对/);
  d.entries[0].reviewStatus='reviewed';assert.throws(()=>finalizeDraft(d),/标注人/);
});
test('manual corrections export without system proposals and preserve unclear values',()=>{
  const d=draft(),e=d.entries[0];Object.assign(e,{reviewStatus:'reviewed',labeledBy:'tester',labeledAt:'2026-10-10',markers:{address:1.2,top:2.1,impact:3.2},stage1:{checkPerformed:'unclear'}});
  const m=finalizeDraft(d);assert.equal(m.samples[0].markers.address,1.2);assert.equal(m.samples[0].systemProposal,undefined);assert.equal(validateManifest(m).samples.length,1);assert.equal(m.samples[0].stage1.checkPerformed,'unclear');
  e.markers.top=.5;assert.throws(()=>finalizeDraft(d),/递增/);e.markers.top=2.1;e.settled=2;assert.throws(()=>finalizeDraft(d),/站定点/);e.settled=null;e.stage1.clubface='guess';assert.throws(()=>finalizeDraft(d),/无效/);
});
test('duplicates are rejected; excluded drafts produce honest zero-sample four-part report',()=>{
  const d=draft();d.entries[0].reviewStatus='excluded';d.entries.push({...d.entries[0]});assert.throws(()=>finalizeDraft(d),/重复/);d.entries.pop();const m=finalizeDraft(d);const r=evaluateCalibration({samples:m.samples});assert.equal(r.samples,0);for(const k of ['detection','freeze','stage1Agreement','observationCoverage'])assert.ok(r[k]);
});
test('draft/report output refuses to overwrite any existing file',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'swing-draft-write-')),file=path.join(dir,'draft.json');try{writeNew(file,draft());const before=fs.readFileSync(file);assert.throws(()=>writeNew(file,{}),/EEXIST/);assert.deepEqual(fs.readFileSync(file),before);}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
