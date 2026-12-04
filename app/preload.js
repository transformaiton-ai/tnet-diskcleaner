'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('disk', {
  onState: (cb) => ipcRenderer.on('state', (_e, s) => cb(s)),
  ready: () => ipcRenderer.send('ready'),
  scan: (id) => ipcRenderer.invoke('scan', id),
  cancel: () => ipcRenderer.invoke('cancel'),
  setDryRun: (on) => ipcRenderer.invoke('dry-run', !!on),
  clean: (body) => ipcRenderer.invoke('clean', body),
  restore: (body) => ipcRenderer.invoke('restore', body),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  showItem: (p) => ipcRenderer.invoke('show-item', p),
  askAi: () => ipcRenderer.invoke('ai-export'),
  optimize: (body) => ipcRenderer.invoke('optimize', body),
  minimize: () => ipcRenderer.send('win-minimize'),
  close: () => ipcRenderer.send('win-close'),
});
