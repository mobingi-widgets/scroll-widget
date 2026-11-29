// The "AI 에이전트 연결" card's page (agent.html) <-> agent-ui.js
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('agent', {
  onModel: (fn) => ipcRenderer.on('agent', (_e, m) => fn(m)),
  act: (action, arg) => ipcRenderer.send('agent-ui', action, arg),
});
