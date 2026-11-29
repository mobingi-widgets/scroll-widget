const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('order', {
  onModel: (fn) => ipcRenderer.on('order-card', (_e, m) => fn(m)),
  act: (action, arg) => ipcRenderer.send('order-ui', action, arg),
});
