const { contextBridge, ipcRenderer } = require('electron');
const invoke = async (name, ...args) => {
  const result = await ipcRenderer.invoke(name, ...args);
  if (!result.ok) throw Error(result.error);
  return result.value;
};
contextBridge.exposeInMainWorld('studio', {
  retainOriginal:()=>invoke('retain-original'),setRetainOriginal:value=>invoke('set-retain-original',value),
  sourceInfo:id=>invoke('source-info',id),openSource:id=>invoke('source-open',id),rescanSource:id=>invoke('source-rescan',id),sourcesFolder:()=>invoke('sources-folder'),
  studySource: key => invoke('study-source', key),
  backupInfo:()=>invoke('backup-info'),backupsFolder:()=>invoke('backups-folder'),
  preparePreview:token=>invoke('prepare-preview',token),commitImportPartial:(token,ranges,reports,reason,heldReports)=>invoke('commit-import-partial',token,ranges,reports,reason,heldReports),
  pendingImports:()=>invoke('pending-imports'),discardPending:id=>invoke('discard-pending',id),deferImport:(reason,reports)=>invoke('defer-import',reason,reports),reviewImport:id=>invoke('review-import',id),
  profiles: () => invoke('profiles'), currentProfile: () => invoke('current-profile'), selectProfile: id => invoke('select-profile', id),
  videos: () => invoke('videos'), importVideo: data => invoke('import', data), saveRecording: (bytes, data) => invoke('save-recording', bytes, data),
  commitImport: (token,start,end) => invoke('commit-import',token,start,end), cancelImport: token => invoke('cancel-import',token), importProgress: token => invoke('import-progress',token),
  nextImport: () => invoke('next-import'), endImportQueue: () => invoke('end-import-queue'),
  commitImportBatch: (token,ranges,reports) => invoke('commit-import-batch',token,ranges,reports), processedFolder: () => invoke('processed-folder'),
  startPhone: data => invoke('phone-start',data), phoneStatus: () => invoke('phone-status'), importPhone: () => invoke('phone-import'), stopPhone: () => invoke('phone-stop'),
  update: (id, data) => invoke('update', id, data), outcome: id => invoke('outcome', id), outcomes: () => invoke('outcomes'), saveOutcome: (id, data) => invoke('save-outcome', id, data), deleteOutcome: id => invoke('delete-outcome', id),
  focusState: stageId => invoke('focus-state', stageId), focusOpenSession: () => invoke('focus-session-open'), focusCreateSession: () => invoke('focus-session-create'), focusAttempts: sessionId => invoke('focus-attempts', sessionId), focusAddAttempt: attempt => invoke('focus-attempt-add', attempt), focusCloseSession: sessionId => invoke('focus-session-close', sessionId), stageObservations: stageId => invoke('stage-observations', stageId), saveStageObservation: observation => invoke('stage-observation-save', observation), delete: id => invoke('delete', id), exportVideo: id => invoke('export', id), dataFolder: () => invoke('data-folder')
});
