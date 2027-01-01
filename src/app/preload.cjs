// Plain JavaScript, because Electron runs preload scripts in a sandbox that can't read TypeScript.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const listen = (channel) => (listener) => {
  const handler = (_event, value) => listener(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.off(channel, handler);
};

/** @type {import('./api.ts').Api} */
const api = {
  initial: () => ipcRenderer.invoke('initial'),
  choose: (kind) => ipcRenderer.invoke('choose', kind),
  drop: (files) => ipcRenderer.invoke('drop', files.map((file) => webUtils.getPathForFile(file))),
  onAnalyzed: listen('analyzed'),
  saveReview: (id, review) => ipcRenderer.send('review', id, review),
  exportCuts: (cuts) => ipcRenderer.invoke('export', cuts),
  chooseMusic: () => ipcRenderer.invoke('music'),
  makeMontage: (cuts, look) => ipcRenderer.invoke('montage', cuts, look),
  onExportProgress: listen('export-progress'),
  reveal: (file) => ipcRenderer.invoke('reveal', file),
};

contextBridge.exposeInMainWorld('api', api);
