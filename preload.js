const { contextBridge, ipcRenderer } = require('electron');

const call = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('shelf', {
  platform: process.platform,
  init: call('init'),
  pickLib: call('pick-lib'),
  setPrefs: call('set-prefs'),
  addRoot: call('add-root'),
  removeRoot: call('remove-root'),
  setHidden: call('set-hidden'),
  scanCheck: call('scan-check'),
  stopCheck: call('stop-check'),
  scan: call('scan'),
  stopScan: call('stop-scan'),
  update: call('update'),
  remove: call('remove'),
  prune: call('prune'),
  clear: call('clear'),
  contextMenu: call('context-menu'),
  readAudio: call('read-audio'),
  setOut: call('set-out'),
  openLib: call('open-lib'),
  rebuildMap: call('rebuild-map'),
  setupSave: call('setup-save'),
  setupDelete: call('setup-delete'),
  setupLayout: call('setup-layout'),
  peaks: call('peaks'),
  processedPath: call('processed-path'),
  drag: (files) => ipcRenderer.send('drag', files),
  reveal: (file) => ipcRenderer.send('reveal', file),
  on: (ch, fn) => ipcRenderer.on(ch, (_e, d) => fn(d)),
});
