const { app, BrowserWindow, ipcMain, dialog, protocol, net, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const { pathToFileURL } = require('node:url');
const { Store, MAX_VIDEO } = require('./store.cjs');
const { Importer } = require('./importer.cjs');
const { PhoneTransfer } = require('./phone-transfer.cjs');
const { ImportQueue } = require('./import-queue.cjs');
const { PendingImports } = require('./pending-imports.cjs');
const { backupLibrary, listBackups, backupsFolder } = require('./library-backup.cjs');
protocol.registerSchemesAsPrivileged([{ scheme: 'studio', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
const dataRoot = process.env.SWING_STUDIO_DATA || path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'SwingStudio');
fs.mkdirSync(dataRoot, { recursive: true });
app.setPath('userData', dataRoot);
let store, win, importer, phone, importQueue, pendingImports;
function handle(name, fn) {
  ipcMain.handle(name, async (event, ...args) => {
    if (event.senderFrame?.url !== 'studio://app/renderer/index.html') return { ok: false, error: '无法访问。' };
    try { return { ok: true, value: await fn(...args) }; } catch(e) { console.error(name, e.message); return { ok: false, error: e.message }; }
  });
}
app.whenReady().then(async () => {
  // Snapshot before Store opens and migrates the library.
  const backup = backupLibrary(dataRoot);
  if (backup.state === 'failed') console.error('backup', backup.error);
  if (backup.state === 'damaged') {
    const choice = await dialog.showMessageBox({ type: 'warning', title: '资料库可能已损坏', message: '资料库没有通过完整性检查，今天没有备份。', detail: `${backup.latest ? `最近一份完好的备份是 ${backup.latest.name}。` : '目前没有可用的备份。'}\n\n建议先退出，不要继续写入。恢复前请先复制整个数据文件夹。程序不会自动替换资料库，视频文件不受影响。`, buttons: ['退出并打开文件夹', '仍然打开'], defaultId: 0, cancelId: 0 });
    if (choice.response === 0) { await shell.openPath(backup.latest ? backupsFolder(dataRoot) : dataRoot); app.quit(); return; }
  }
  store = new Store(dataRoot);
  importer = new Importer(store);
  await importer.removeStalePreviews();
  phone = new PhoneTransfer(dataRoot);
  importQueue = new ImportQueue(importer,()=>store.needUser());
  pendingImports = new PendingImports(store);
  protocol.handle('studio', async request => {
    try {
      const url = new URL(request.url);
      let file;
      if(url.hostname==='app'&&url.pathname.startsWith('/thumbnail/'))return net.fetch(pathToFileURL(store.thumbnailFile(url.pathname.slice(11))).href);
      if (url.hostname === 'app' && (url.pathname.startsWith('/media/') || url.pathname.startsWith('/import/'))) {
        file = url.pathname.startsWith('/import/') ? importer.previewSource(url.pathname.slice(8)) : store.file(url.pathname.slice(7));
        const size=fs.statSync(file).size,range=request.headers.get('range');
        let start=0,end=size-1,status=200;
        if(range){const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m)return new Response('',{status:416});
          start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));end=m[1]&&m[2]?Math.min(Number(m[2]),size-1):size-1;status=206;
          if(start>end||start>=size)return new Response('',{status:416,headers:{'Content-Range':`bytes */${size}`}});
        }
        const headers={'Content-Type':path.extname(file)==='.webm'?'video/webm':'video/mp4','Content-Length':String(end-start+1),'Accept-Ranges':'bytes','Cache-Control':'no-store'};
        if(status===206)headers['Content-Range']=`bytes ${start}-${end}/${size}`;
        return new Response(request.method==='HEAD'?null:Readable.toWeb(fs.createReadStream(file,{start,end})),{status,headers});
      }
      else if (url.hostname === 'app') {
        const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
        if (!/^(renderer|vendor|models)\//.test(relative)) return new Response('', { status: 403 });
        file = path.resolve(__dirname, relative);
        const rel = path.relative(__dirname, file);
        if (rel.startsWith('..') || path.isAbsolute(rel)) return new Response('', { status: 403 });
      } else return new Response('', { status: 404 });
      return await net.fetch(pathToFileURL(file).href, { headers: request.headers.has('range') ? { Range: request.headers.get('range') } : {} });
    } catch { return new Response('Not found', { status: 404 }); }
  });
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const allowed=permission === 'media' && contents === win?.webContents && details.requestingUrl?.startsWith('studio://app/') && !(details.mediaTypes || []).includes('audio');
    if(process.env.SWING_CAMERA_DIAGNOSTICS==='1')console.log('CAMERA_PERMISSION',JSON.stringify({permission,details,url:contents?.getURL(),allowed}));
    callback(!!allowed);
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, origin) => contents === win?.webContents && permission === 'media' && origin.startsWith('studio://app'));
  handle('profiles', () => store.profiles());
  handle('current-profile', () => store.needUser());
  handle('select-profile', id => {if(importer.pending||importer.processing||phone.current||importQueue.current)throw Error('请先完成或取消视频导入。');return store.selectProfile(id);});
  handle('videos', () => store.list());
  handle('retain-original',()=>store.retainOriginal());
  handle('set-retain-original',value=>{if(importer.pending||importer.processing||phone.current||importQueue.current)throw Error('请先结束当前导入。');return store.setRetainOriginal(value);});
  handle('source-info',id=>store.sourceForVideo(id));
  handle('source-open',async id=>{const source=store.sourceForVideo(id);if(!source)throw Error('这段视频没有保留原片。');const error=await shell.openPath(store.sourceFile(source.id));if(error)throw Error(error);return true;});
  handle('sources-folder',()=>shell.openPath(store.sourcesFolder()));
  handle('source-rescan',async id=>{
    if(importer.pending||importer.processing||phone.current||importQueue.current)throw Error('请先结束当前导入。');
    const video=store.get(id),source=store.sourceForVideo(id);if(!source)throw Error('这段视频没有保留原片。');
    const meta={title:source.name,angle:video.angle,angle_source:video.angle_source,club:video.club,setup:video.setup};
    const previousReports=store.sourceReports(source.id);
    const prepared=await importQueue.start([store.sourceFile(source.id)],meta);
    if(importer.pending){importer.pending.originalName=source.name;importer.pending.retainedSourceId=source.id;}
    return {...prepared,name:source.name,metadata:meta,previousReports};
  });
  handle('import', async metadata => {
    if(importer.pending||importer.processing||phone.current||importQueue.current)throw Error('请先完成或取消当前导入。');
    const owner = store.needUser().id;
    const result = await dialog.showOpenDialog(win, { title: '导入挥杆视频', filters: [{ name: '视频', extensions: ['mp4','mov','webm','m4v'] }], properties: ['openFile','multiSelections'] });
    if (result.canceled || !result.filePaths[0]) return null;
    if (store.needUser().id !== owner) throw Error('用户已切换，请重新导入。');
    return importQueue.start(result.filePaths, metadata);
  });
  handle('commit-import', (token,start,end) => importer.commit(token,start,end));
  handle('commit-import-batch', async(token,ranges,reports) => {const ids=await importer.commitBatch(token,ranges,reports);if(importQueue.current?.reviewId)await pendingImports.remove(importQueue.current.reviewId);return ids;});
  handle('prepare-preview',token=>importer.preparePreview(token));
  // Save the reliable swings of one source and keep the original in the
  // pending list for the uncertain ones. The original is kept first, so a
  // failure can never lose the swings that still need a human look.
  handle('commit-import-partial',async(token,ranges,reports,reason,heldReports)=>{
    const q=importQueue.current,p=importer.need(token);
    if(!q||q.owner!==store.needUser().id||q.index<1||q.reviewId||importer.processing)throw Error('当前视频不可分开保存。');
    const id=await pendingImports.keep(q.files[q.index-1],q.metadata,reason,heldReports);
    try{const ids=await importer.commitBatch(token,ranges,reports);pendingImports.markSaved(id,ranges);return {saved:ids,deferred:id,reason};}
    catch(e){
      if(importer.pending!==p||p.controller.signal.aborted){await pendingImports.remove(id);throw e;}
      const failed='自动剪辑失败，整段视频留待处理：'+e.message;pendingImports.setReason(id,failed);importer.close();await importer.whenIdle();
      return {saved:[],deferred:id,reason:failed};
    }
  });
  handle('pending-imports',()=>pendingImports.list());
  handle('discard-pending',async id=>{
    if(phone.current||importQueue.current||importer.pending||importer.processing)throw Error('请先结束当前导入。');
    const row=pendingImports.get(id),saved=row.metadata.autoSaved?.length;
    const choice=await dialog.showMessageBox(win,{type:'question',buttons:['保留','移除'],defaultId:0,cancelId:0,title:'移除待处理视频',message:`移除“${row.name}”？`,detail:`会删除电脑上为它保留的这份视频副本，不能恢复。${saved?`已自动保存的 ${saved} 杆不受影响。`:''}手机里的原视频不受影响。`});
    if(choice.response!==1)return false;await pendingImports.remove(id);return true;
  });
  handle('defer-import',async (reason,reports)=>{
    const q=importQueue.current;if(!q||q.owner!==store.needUser().id||q.index<1||importer.processing)throw Error('当前视频不可转入待处理。');
    const index=q.index,pending=importer.pending;
    let id=q.reviewId;
    if(!id)id=await pendingImports.keep(q.files[index-1],q.metadata,reason,reports);
    else if(Array.isArray(reports)&&reports.length)store.saveDetectionReports(reports.map(r=>({...r,status:r.status==='discarded'?'discarded':'deferred'})),{pendingImportId:id,sourceName:q.files[index-1].split(/[\\/]/).at(-1)});
    if(importQueue.current===q&&q.index===index&&importer.pending===pending){importer.close();await importer.whenIdle();}return id;
  });
  handle('review-import',async id=>{
    if(phone.current||importQueue.current||importer.pending||importer.processing)throw Error('请先结束当前导入。');
    const row=pendingImports.get(id),source=await importQueue.start([row.file],row.metadata);importQueue.current.reviewId=id;
    if(importer.pending)importer.pending.originalName=row.name;return {...source,name:row.name,metadata:row.metadata};
  });
  handle('cancel-import', async token => {importer.cancel(token);await importer.whenIdle();});
  handle('next-import', async()=>{const next=await importQueue.next();if(!next&&phone.current)await phone.stop();return next;});
  handle('end-import-queue',async()=>{await importQueue.stop();if(phone.current)await phone.stop();});
  handle('import-progress', token => importer.need(token).progress);
  handle('phone-start', metadata => {if(importer.pending||importer.processing||importQueue.current)throw Error('请先完成当前剪辑。');return phone.start(store.needUser(),metadata);});
  handle('phone-status', () => phone.status());
  handle('phone-import', async()=>{const source=phone.take(store.needUser());try{return await importQueue.start(source.files||[source.file],source.metadata);}catch(e){await phone.stop();throw e;}});
  handle('phone-stop', () => phone.stop());
  handle('save-recording', (bytes, metadata) => {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_VIDEO) throw Error('录像文件过大。');
    return store.save(Buffer.from(bytes), '.webm', metadata);
  });
  handle('update', (id, changes) => store.update(id, changes));
  handle('outcome', id => store.getOutcome(id));
  handle('outcomes', () => store.listOutcomes());
  handle('save-outcome', (id, outcome) => store.saveOutcome(id, outcome));
  handle('delete-outcome', id => store.deleteOutcome(id));
  handle('focus-state', stageId => store.getFocusStageState(stageId || undefined));
  handle('focus-session-open', () => store.openPracticeSession());
  handle('focus-session-create', () => store.createPracticeSession());
  handle('focus-attempts', sessionId => store.focusAttempts(sessionId));
  handle('focus-attempt-add', attempt => store.addFocusAttempt(attempt));
  handle('focus-session-close', sessionId => store.closePracticeSession(sessionId));
  handle('stage-observations', stageId => store.stageObservations(stageId));
  handle('stage-observation-save', observation => store.saveStageObservation(observation));
  handle('delete', async id => {
    const row = store.get(id), owner = store.needUser().id;
    const choice = await dialog.showMessageBox(win, { type: 'question', buttons: ['保留','删除'], defaultId: 0, cancelId: 0, title: '删除视频', message: `删除“${row.title}”及分析记录？`, detail: '只删除当前挥杆片段；保留的完整原片仍留在 sources 文件夹，外部原文件也不受影响。' });
    if (choice.response === 1 && store.needUser().id === owner) { store.delete(id); return true; } return false;
  });
  handle('export', async id => {
    const row = store.get(id), file = store.file(id);
    const result = await dialog.showSaveDialog(win, { title: '导出原视频', defaultPath: `swing-${row.created.slice(0,10)}${row.ext}` });
    if (result.canceled) return false;
    fs.copyFileSync(file, result.filePath); return true;
  });
  handle('backup-info', () => ({ state: backup.state, latest: listBackups(dataRoot)[0]?.name || null }));
  handle('backups-folder', () => { fs.mkdirSync(backupsFolder(dataRoot), { recursive: true }); return shell.openPath(backupsFolder(dataRoot)); });
  handle('data-folder', () => { store.needUser(); return shell.openPath(dataRoot); });
  handle('study-source', key => {
    const sources={book:'https://www.simonandschuster.com/books/Ben-Hogans-Five-Lessons/Ben-Hogan/9781668024119',hogan:'https://www.golfdigest.com/story/how-to-develop-a-swing-that-repeats',outline:'https://www.perlego.com/book/5537071/ben-hogans-five-lessons-the-modern-fundamentals-of-golf-pdf'};
    if(!Object.hasOwn(sources,key))throw Error('未知的教学来源。');return shell.openExternal(sources[key]);
  });
  handle('processed-folder', () => shell.openPath(store.processedFolder()));
  win = new BrowserWindow({ show: process.env.SWING_STUDIO_TEST !== '1', width: 1440, height: 980, minWidth: 1000, minHeight: 740, backgroundColor: '#111916', icon: path.join(__dirname,'renderer/icon.png'), title: 'Swing Studio · 挥杆实验室', autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  await win.loadURL('studio://app/renderer/index.html');
});
app.on('window-all-closed', () => app.quit());
let cleaningUp=false;
app.on('before-quit',event=>{if(phone?.current&&!cleaningUp){event.preventDefault();cleaningUp=true;importQueue.stop().then(()=>phone.stop()).catch(()=>{}).finally(()=>app.quit());}});
app.on('will-quit', () => {importer?.close();store?.close();});
