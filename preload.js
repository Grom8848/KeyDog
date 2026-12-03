'use strict';
const { contextBridge, ipcRenderer } = require('electron');
// 注意：Electron 沙箱模式下 preload 不能 require 本地文件，
// 规格数据与版本号改由主进程通过 IPC 同步提供。
const spec = ipcRenderer.sendSync('spec-get');
const appVersion = ipcRenderer.sendSync('version-get');

contextBridge.exposeInMainWorld('keydog', {
  spec,
  appVersion,
  on: (channel, fn) => ipcRenderer.on(channel, (_e, ...args) => fn(...args)),
  send: (channel, payload) => ipcRenderer.send(channel, payload),
  getSettings: () => ipcRenderer.sendSync('settings-get'),
  pickImage: () => ipcRenderer.invoke('pick-image'),
  demo: (id, kind) => ipcRenderer.send('dog-demo', { id, kind }),
  locate: (id) => ipcRenderer.send('dog-locate', id),
  recenter: (id) => ipcRenderer.send('dog-recenter', id),
  testReminder: (kind) => ipcRenderer.invoke('reminder-test', kind),
  openConfigDir: () => ipcRenderer.send('open-config-dir'),
  resetStats: () => ipcRenderer.send('stats-reset'),
  elevatedState: () => ipcRenderer.invoke('elevated-state'),
  elevateNow: () => ipcRenderer.send('elevate-now'),
  openSettings: (tab) => ipcRenderer.send('open-settings', tab),
  quit: () => ipcRenderer.send('app-quit'),
  removeDog: (id) => ipcRenderer.send('remove-dog', id)
});
