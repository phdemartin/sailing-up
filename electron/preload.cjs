const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sailingUpDesktop', {
  isElectron: true,
  platform: process.platform,
  quit: () => ipcRenderer.invoke('sailing-up:quit'),
  toggleFullscreen: () => ipcRenderer.invoke('sailing-up:toggle-fullscreen'),
});
